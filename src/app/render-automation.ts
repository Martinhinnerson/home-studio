// Render's "Automation draft" (#429, #286): make or open a simple automation about things in the house, read what it
// does in a sentence, try it on made-up events in the simulated house, compare that with the generated rule, and copy
// the YAML for Home Assistant. A draft: nothing is ever sent anywhere and nothing is written to the house file. Drafts
// are saved where the command line and the chat agent keep theirs (automation-store.ts). The logic is in
// automation-try.ts.

import { parse } from 'yaml';
import { automationYaml, canonicalize, draftRefs, draftYaml, modelIndex, readDraft, resolveDraft, type Draft, type ModelIndex, type Problem, type Resolved } from '../core/automation-draft.ts';
import { simulate } from '../core/automation-sim.ts';
import { sunDay, sunHhmm, sunSite } from '../core/sun-day.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';
import { download } from './files.ts';
import type { SimulatedStates } from './render-sim.ts';
import { catalogue, choices, compare, emptyDraft, examples, keepNames, pick, problemText, scenario, sentence, slug, startFrom, sunLine, timeline, unlinked, whyNot, type Field, type Line } from './automation-try.ts';
import { draftsFor, type DraftStore, type Kept } from './automation-store.ts';
import { askConfirm, askText } from './ask-dialog.ts';
import { t, tn } from './i18n.ts';

export interface AutomationHost {
  ed: Editor;
  sim(): SimulatedStates | null;
  /** Before states are shown: a season would hide them. */
  starting(): void;
  /** The simulated states changed by a try-out: the panel's boxes follow. */
  changed(): void;
  /** The element the house is drawn in: the simulation is marked there. */
  stage(): HTMLElement | null;
}

const WAIT_STEP = 900;

export class AutomationTry {
  readonly el: HTMLDetailsElement;
  private body: HTMLElement;
  draft: Draft = emptyDraft();
  private situation = { home: true, lux: 5, trigger: 0 };
  private lines: Line[] = [];
  private shown = -1;
  /** The states as they were before the try-out (null: none running). */
  private before: Map<string, { state: string; attributes: Record<string, unknown> }> | null = null;
  private note = '';
  private timer = 0;
  private lists = 0;
  /** The saved draft being edited (null: a new one), and the draft as it was when opened or saved. */
  private from: Kept | null = null;
  private baseline: string | null = null;
  private store: DraftStore | null = null;
  private kept: Kept[] = [];
  /** Why no drafts can be saved here; '' while it is not known. */
  private why = '';
  private storeOf: unknown = null;
  private busy = false;
  /** Folded parts that are open, across redraws. */
  private opened = new Set<string>();
  /** The field waiting for a click in the house. */
  private pointing: { id: string; field: Field; set: (ref: string) => void; said: string } | null = null;
  private says = h('p', { class: 'auto-sentence', 'data-auto': 'sentence', 'aria-live': 'polite' });
  private badge = h('div', { class: 'auto-badge', role: 'status', 'data-auto': 'badge', hidden: '' });

  constructor(private host: AutomationHost) {
    this.body = h('div', {});
    this.el = h('details', { class: 'render-sec render-auto' },
      h('summary', {}, h('h5', {}, t('Automation draft'))), this.body) as HTMLDetailsElement;
    this.el.addEventListener('toggle', () => { if (this.el.open) { this.draw(); void this.loadKept(); } });
  }

  dispose(): void { this.stopPlaying(); this.badge.remove(); }

  /** Render was left: the try-out ends, the draft stays. */
  left(): void { this.pointing = null; this.restore(); }

  /** The house is about to show something else (a new build, a season, Live): end the try-out. */
  reset(): void {
    this.restore();
    this.note = '';
    if (this.el.open) { this.draw(); void this.loadKept(); }
  }

  /** The person chose a date or time themselves: it stays when the try-out ends. */
  timeChosen(): void {
    this.stopPlaying();
    this.startTime = null;
    this.reset();
  }

  private index(): { ix: ModelIndex; cat: Map<string, string> } | null {
    const house = docHouse(this.host.ed);                // not ed.house: that waits for the editor's own model
    if (!house) return null;
    const ix = modelIndex(house, this.host.ed.raw);
    return { ix, cat: catalogue(ix) };
  }

  /** The rule as far as it goes, what is wrong with it, and whether something is still to be chosen or answered. */
  private resolve(ix: ModelIndex, cat: Map<string, string>): { rule: Resolved; problems: Problem[]; open: boolean } {
    const d = this.draft;
    keepNames(d, ix, cat);
    if (!this.from) d.name = slug(d.title ?? '');         // a saved draft keeps its name: it is the rule's id in Home Assistant
    this.baseline ??= draftYaml(d);
    const known = (ref: string) => ix.things.has(ref) || !!d.names?.[ref];
    const rule = resolveDraft(docHouse(this.host.ed)!, this.host.ed.raw, d, ix);
    // what is not chosen yet, or asked about, is not a removed thing
    return { rule, problems: rule.problems.filter((p) => p.code !== 'removed' || (!!p.ref && known(p.ref))), open: draftRefs(d).some((r) => !known(r.ref)) };
  }

  // --- saved drafts -------------------------------------------------------------------------------------
  private get dirty(): boolean { return this.baseline !== null && draftYaml(this.draft) !== this.baseline; }

  private async loadKept(): Promise<void> {
    const source = this.host.ed.source;
    if (!source || (this.storeOf === source && (this.store || this.why))) return;
    this.storeOf = source;
    this.store = null; this.kept = []; this.why = '';
    try {
      const got = await draftsFor(source);
      const kept = 'why' in got ? [] : await got.store.load();
      if (this.storeOf !== source) return;
      if ('why' in got) this.why = got.why; else { this.store = got.store; this.kept = kept; }
    } catch (e) { this.why = (e as Error).message; }
    if (this.from && !this.kept.some((k) => k.name === this.from!.name)) this.from = null;     // the house is another copy: it is new there
    if (this.el.open) this.draw();
  }

  /** Something the store does, one at a time; the list is what it answers, or the latest when it refuses. */
  private async keep(run: (store: DraftStore) => Promise<Kept[]>): Promise<boolean> {
    const store = this.store;
    if (!store || this.busy) return false;
    this.busy = true;
    try { this.kept = await run(store); return true; }
    catch (e) {
      this.note = (e as Error).message;
      this.kept = await store.load().catch(() => this.kept);
      return false;
    } finally { this.busy = false; }
  }

  private async save(): Promise<void> {
    const d = this.draft;
    if (!d.title) {
      const title = await askText(t('Save the draft'), t('Name'), '', t('Save'));
      if (!title) return;
      d.title = title;
    }
    if (!this.from) d.name = this.freeName(slug(d.title));
    const draft = structuredClone(d);
    if (await this.keep((s) => s.save(draft, this.from?.text ?? null))) {
      this.from = this.kept.find((k) => k.name === draft.name) ?? null;
      this.baseline = draftYaml(draft);
      this.note = t('Saved.');
    }
    this.draw();
  }

  private freeName(name: string): string {
    let out = name;
    for (let i = 2; this.kept.some((k) => k.name === out); i++) out = `${name.slice(0, 60)}-${i}`;
    return out;
  }

  /** Take over a draft; unsaved changes to the one shown are asked about. False when the person keeps those. */
  private async adopt(draft: Draft, from: Kept | null = null): Promise<boolean> {
    if (this.dirty && !await askConfirm(t('Leave this draft?'), t('Your changes to it are not saved.'), t('Discard'), true)) { this.draw(); return false; }
    this.restore();
    this.draft = draft;
    this.from = from;
    this.baseline = null;
    this.pointing = null;
    this.situation.trigger = 0;
    this.note = '';
    this.draw();
    return true;
  }

  /** Start a draft from a thing or room of the house (its model id), or only show the section. */
  async begin(id: string | null): Promise<void> {
    const at = this.index();
    if (!at) return;
    this.el.open = true;
    this.draw();
    void this.loadKept();
    this.el.scrollIntoView({ block: 'start' });
    this.el.querySelector('summary')?.focus({ preventScroll: true });
    if (id === null) return;
    const got = startFrom(at.ix, at.cat, id);
    if ('why' in got) { this.note = got.why; this.draw(); }
    else await this.adopt(got.draft);
  }

  /** A saved or opened text as a draft, or why it cannot be shown. */
  private read(text: string, name: string): { draft: Draft } | { why: string } {
    let value: unknown;
    try { value = parse(text); } catch { value = null; }
    const { draft, problems } = readDraft(value, name);
    if (!problems.length) return { draft };
    const no = problems.find((p) => p.code === 'unsupported'), what = no ? /'([^']+)'/.exec(no.message)?.[1] : undefined;
    return { why: what ? t('This draft asks for “{what}”, which Home Studio does not offer. A draft can turn lights, switches, fans and media players on or off.', { what }) : t('That file is not an automation draft this can show.') };
  }

  private savedList(ix: ModelIndex): (HTMLElement | null)[] {
    if (this.why) return [h('p', { class: 'muted', 'data-auto': 'why' }, this.why)];
    if (!this.store || !this.kept.length) return [];
    const rows = this.kept.map((k) => {
      const got = this.read(k.text, k.name), draft = 'draft' in got ? got.draft : null, title = draft?.title || k.name;
      const bad = draft ? (canonicalize(draft, ix), !resolveDraft(docHouse(this.host.ed)!, this.host.ed.raw, draft, ix).ok) : true;
      const act = (id: string, text: string, run: () => void, off = false) => {
        const b = this.button(`${id}-${k.name}`, text, run);
        if (id !== 'open') b.setAttribute('aria-label', `${text}: ${title}`);
        b.disabled = off;
        return b;
      };
      const open = act('open', title, () => { if (draft) void this.adopt(draft, k); }, !draft);
      if (this.from?.name === k.name) open.setAttribute('aria-current', 'true');
      return h('li', { 'data-kept': k.name }, open,
        ...(bad ? [h('p', { class: 'auto-problem' }, 'why' in got ? got.why : t('Something it uses is missing. Open it to see what.'))] : []),
        h('div', { class: 'auto-tools' },
          act('copy', t('Copy'), () => { if (draft) void this.duplicate(draft, title); }, !draft),
          act('rename', t('Rename'), () => { if (draft) void this.rename(k, draft, title); }, !draft),
          act('delete', t('Delete'), () => void this.remove(k, title))));
    });
    return [h('h6', {}, t('Saved drafts')), h('ul', { class: 'auto-kept', 'data-auto': 'kept' }, ...rows)];
  }

  private async duplicate(draft: Draft, title: string): Promise<void> {
    const copy = { ...structuredClone(draft), title: t('{name} (copy)', { name: title }) };
    copy.name = this.freeName(slug(copy.title));
    if (await this.keep((s) => s.save(copy, null))) this.note = t('Copied as “{name}”.', { name: copy.title });
    this.draw();
  }

  /** The name people see. The file's name, the rule's id, stays: an automation already installed is still the same one. */
  private async rename(k: Kept, draft: Draft, was: string): Promise<void> {
    const title = await askText(t('Rename the draft'), t('Name'), was, t('Rename'));
    if (!title || title === was) return;
    const next = { ...draft, name: k.name, title };
    if (await this.keep((s) => s.save(next, k.text)) && this.from?.name === k.name) {
      const clean = !this.dirty;
      this.from = this.kept.find((x) => x.name === k.name) ?? null;
      this.draft.title = title;
      if (clean) this.baseline = null;
    }
    this.draw();
  }

  private async remove(k: Kept, title: string): Promise<void> {
    if (!await askConfirm(t('Delete “{name}”?', { name: title }), t('The draft is deleted. An automation you have already added to Home Assistant stays there.'), t('Delete'), true)) return;
    if (await this.keep((s) => s.remove(k)) && this.from?.name === k.name) {
      this.restore();
      this.from = null; this.draft = emptyDraft(); this.baseline = null;
    }
    this.draw();
  }

  /** Something in the draft changed: the try-out shown is of the old one. */
  private edited(): void {
    this.note = '';
    this.pointing = null;
    this.restore();
    this.draw();
  }

  private draw(): void {
    const at = this.index();
    if (!at) return;
    const focused = this.body.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.auto : undefined;
    this.lists = 0;
    const { ix, cat } = at, d = this.draft;
    const { rule, problems, open } = this.resolve(ix, cat);
    const words = (ref: string) => cat.get(ref) ?? d.names?.[ref] ?? `“${ref}”`, entityWords = this.entityWords(ix, cat);
    const wrong = (at: string) => [...new Set(problems.filter((p) => p.at === at).map((p) => problemText(p, p.ref ? (cat.get(p.ref) ?? d.names?.[p.ref] ?? entityWords(p.ref)) : t('The draft'))))];

    const starts = examples(ix, cat);
    const from = this.select('start', t('Start from'), [['', t('Choose…')], ['empty', t('An empty draft')], ...starts.map((x, i) => [String(i), x.label] as [string, string])], '', (v) => {
      if (!v) return;
      void this.adopt(v === 'empty' ? emptyDraft() : structuredClone(starts[Number(v)]!.draft));
    });
    const file = h('input', { type: 'file', accept: '.yaml,.yml,.json', hidden: '', 'data-auto': 'file' }) as HTMLInputElement;
    file.onchange = () => { const f = file.files?.[0]; if (f) void f.text().then((text) => this.openText(text)); };
    const openFile = this.button('open', t('Open a draft file…'), () => file.click());
    const title = this.input('title', t('Name'), d.title ?? '', (v) => { if (v) d.title = v; else delete d.title; this.edited(); });

    const rows = (kind: 'trigger' | 'conditions' | 'actions', draw: (s: any, i: number) => HTMLElement[]) => d[kind].map((s, i) => {
      const row = h('div', { class: 'auto-row', 'data-row': `${kind}-${i}` }, ...draw(s, i), ...wrong(`${kind}[${i}]`).map((p) => h('p', { class: 'auto-problem', 'data-auto': 'problem' }, p)));
      if (kind === 'conditions' || d[kind].length > 1) {
        row.append(this.button(`remove-${kind}-${i}`, t('Remove'), () => { d[kind].splice(i, 1); this.situation.trigger = 0; this.edited(); }));
      }
      return row;
    });

    const says = sentence(d, ix, words, rule.periods);
    if (this.says.textContent !== says) this.says.textContent = says;
    this.body.replaceChildren(...[
      h('p', { class: 'render-live-notice', 'data-auto': 'draft-mark' }, t('A draft. Nothing is sent to Home Assistant.')),
      ...this.savedList(ix).filter((x) => x !== null),
      h('div', { class: 'auto-row' }, from, openFile, file),
      title,
      this.says,
      h('h6', {}, t('When')),
      ...rows('trigger', (s, i) => this.triggerRow(ix, cat, s, i)),
      this.button('add-trigger', t('Or when…'), () => { d.trigger.push({ motion: '' }); this.edited(); }),
      h('h6', {}, t('Only if')),
      ...rows('conditions', (s, i) => this.conditionRow(ix, cat, s, i)),
      this.addCondition(),
      h('h6', {}, t('Then')),
      ...rows('actions', (s, i) => this.actionRow(ix, cat, s, i)),
      this.button('add-action', t('And also…'), () => { d.actions.push({ turn_on: '' }); this.edited(); }),
      h('div', { class: 'auto-result' }, ...this.result(ix, cat, rule, open, problems.some((p) => p.severity === 'error'), words, entityWords).filter((x) => x !== null)),
    ]);
    if (focused) this.body.querySelector<HTMLElement>(`[data-auto="${focused}"]`)?.focus({ preventScroll: true });
  }

  // --- the form ---------------------------------------------------------------------------------------
  private button(id: string, text: string, click: () => void): HTMLButtonElement {
    const b = h('button', { type: 'button', 'data-auto': id }, text) as HTMLButtonElement;
    b.onclick = click;
    return b;
  }

  private input(id: string, label: string, value: string, change: (v: string) => void, attrs: Record<string, string> = {}): HTMLElement {
    const el = h('input', { type: 'text', 'data-auto': id, ...attrs }) as HTMLInputElement;
    el.value = value;
    el.onchange = () => change(el.value.trim());
    return h('label', { class: 'auto-field' }, h('span', {}, label), el);
  }

  private select(id: string, label: string, options: [string, string][], value: string, change: (v: string) => void): HTMLElement {
    const el = h('select', { 'data-auto': id }) as HTMLSelectElement;
    el.replaceChildren(...options.map(([v, text]) => new Option(text, v)));
    el.value = value;
    el.onchange = () => change(el.value);
    return h('label', { class: 'auto-field' }, h('span', {}, label), el);
  }

  /** A place or thing by name; `ref` is its id (or what was typed, while it means nothing or several). */
  private place(id: string, label: string, ix: ModelIndex, cat: Map<string, string>, field: Field, ref: string, set: (ref: string) => void): HTMLElement[] {
    const list = h('datalist', { id: `auto-list-${++this.lists}` }, ...choices(ix, cat, field).map((e) => new Option(e.label, e.label)));
    const known = cat.get(ref), removed = !known ? this.draft.names?.[ref] : undefined;
    const el = this.input(id, label, known ?? removed ?? ref, (v) => {
      const got = v ? pick(ix, cat, field, v) : null;
      set(got && 'id' in got ? got.id : v);
      this.edited();
    }, { list: list.id, autocomplete: 'off' });
    const pointing = this.pointing?.id === id ? this.pointing : null;
    const point = this.button(`${id}-point`, pointing ? t('Cancel') : t('Point at it'), () => { this.pointing = pointing ? null : { id, field, set, said: '' }; this.draw(); });
    point.setAttribute('aria-pressed', String(!!pointing));
    const without = unlinked(ix, cat, field), out: HTMLElement[] = [el, list, point];
    if (pointing) out.push(h('p', { class: 'auto-note', role: 'status', 'data-auto': 'pointing' }, pointing.said || (field === 'motion' || field === 'dark' ? t('Click a lamp or a door in the room.') : t('Click it in the house.'))));
    if (without.length) {
      out.push(this.fold(`${id}-without`, tn(without.length, '{n} is not linked and cannot be chosen', '{n} are not linked and cannot be chosen'),
        h('p', {}, without.map((e) => e.label).join(', ')), h('p', { class: 'muted' }, t('An automation can only use what is linked to Home Assistant. Select the thing in the editor and link it under Properties.'))));
    }
    if (ref && !known && !removed) {
      const got = pick(ix, cat, field, ref);
      if ('no' in got) out.push(h('p', { class: 'auto-problem', 'data-auto': 'no' }, got.no));
      else if (!('id' in got)) {
        const entries = 'ask' in got ? got.ask : got.none;
        out.push(h('div', { class: 'auto-ask', role: 'group' },
          h('p', {}, 'ask' in got ? t('Which “{text}” do you mean?', { text: ref }) : t('Nothing here is called “{text}”.', { text: ref })),
          ...entries.map((e) => this.button(`${id}-pick`, e.label, () => { set(e.id); this.edited(); }))));
      }
    }
    return out;
  }

  private fold(id: string, title: string, ...kids: HTMLElement[]): HTMLElement {
    const el = h('details', { class: 'auto-fold', 'data-auto': id, ...(this.opened.has(id) ? { open: '' } : {}) }, h('summary', {}, title), ...kids) as HTMLDetailsElement;
    el.addEventListener('toggle', () => { if (el.open) this.opened.add(id); else this.opened.delete(id); });
    return el;
  }

  /** Something was clicked in the house (the viewer's select event). Sensors and floors are not drawn as things to click:
   *  where a room is wanted, a lamp or door in it stands for it. */
  pointed(entity: string | null): void {
    const p = this.pointing, at = p && this.index();
    if (!p || !at) return;
    const things = entity ? [...at.ix.things.values()].filter((x) => x.entities.includes(entity)) : [];
    const rooms = p.field === 'motion' || p.field === 'dark' ? things.map((x) => x.parent).filter((x): x is string => !!x && at.ix.things.get(x)?.kind === 'room') : [];
    const ids = [...rooms, ...things.map((x) => x.id)];
    const id = ids.find((x) => !whyNot(at.ix, at.cat, p.field, x));
    if (id) { p.set(id); this.edited(); return; }
    p.said = (ids[0] ? whyNot(at.ix, at.cat, p.field, ids[0])! : t('That is not linked to Home Assistant, so it cannot be chosen.')) + ' ' + t('Click something else.');
    this.draw();
  }

  /** A click in the house is picking something for the draft. */
  get isPointing(): boolean { return !!this.pointing; }

  /** Escape stops pointing first. */
  stopPointing(): boolean {
    if (!this.pointing) return false;
    this.pointing = null;
    this.draw();
    return true;
  }

  private minutes(id: string, label: string, value: unknown, set: (v: string | null) => void): HTMLElement {
    const now = typeof value === 'string' ? value : '';
    const sec = now ? (/^(\d+)m$/.exec(now)?.[1] ?? now) : '';
    return this.input(id, label, sec, (v) => {
      const n = Number(v.replace(',', '.'));
      set(v === '' ? null : Number.isFinite(n) && n > 0 ? (Number.isInteger(n) ? `${n}m` : `${Math.round(n * 60)}s`) : v);
      this.edited();
    }, { inputmode: 'decimal' });
  }

  private triggerRow(ix: ModelIndex, cat: Map<string, string>, s: any, i: number): HTMLElement[] {
    const kinds: [string, string][] = [['motion', t('there is motion')], ['occupied', t('someone stays')], ['vacant', t('there is no motion')],
      ['opened', t('something opens')], ['closed', t('something closes')], ['pressed', t('a button is pressed')], ['sun', t('the sun rises or sets')], ['time', t('the clock says')]];
    const kind = kinds.find(([k]) => s[k] !== undefined)?.[0] ?? 'motion';
    const id = `trigger-${i}`;
    const out = [this.select(`${id}-kind`, t('Happens'), kinds, kind, (v) => {
      this.draft.trigger[i] = v === 'sun' ? { sun: 'sunset' } : v === 'time' ? { time: '07:00' } : { [v]: '', ...(v === 'vacant' || v === 'occupied' ? { for: '5m' } : {}) };
      this.edited();
    })];
    if (kind === 'sun') out.push(this.select(`${id}-sun`, t('Sun'), [['sunset', t('sunset')], ['sunrise', t('sunrise')]], s.sun, (v) => { s.sun = v; this.edited(); }),
      this.input(`${id}-offset`, t('Minutes after (− before)'), s.offset ? String(s.offset).replace(/m$/, '') : '', (v) => {
        if (v && Number(v)) s.offset = `${Number(v)}m`; else delete s.offset;
        this.edited();
      }, { inputmode: 'numeric' }));
    else if (kind === 'time') out.push(this.input(`${id}-time`, t('Time'), s.time, (v) => { s.time = v; this.edited(); }, { type: 'time' }));
    else {
      const field: Field = kind === 'opened' || kind === 'closed' ? 'contact' : kind === 'pressed' ? 'button' : 'motion';
      out.push(...this.place(`${id}-place`, t('Where'), ix, cat, field, s[kind], (v) => { s[kind] = v; }));
      if (kind === 'occupied' || kind === 'vacant' || kind === 'opened' || kind === 'closed') {
        out.push(this.minutes(`${id}-for`, t('For (minutes)'), s.for, (v) => { if (v) s.for = v; else delete s.for; }));
      }
    }
    return out;
  }

  private addCondition(): HTMLElement {
    return this.select('add-condition', t('Add'), [['', t('Choose…')], ['between', t('between two times')], ['dark', t('it is dark')], ['someone_home', t('someone is home')], ['nobody_home', t('nobody is home')]], '', (v) => {
      if (!v) return;
      this.draft.conditions.push(v === 'between' ? { between: ['sunset', '23:00'] } : v === 'dark' ? { dark: '', below: 30 } : { [v]: true });
      this.edited();
    });
  }

  private conditionRow(ix: ModelIndex, cat: Map<string, string>, s: any, i: number): HTMLElement[] {
    const id = `condition-${i}`;
    if (s.between) {
      return (['from', 'to'] as const).flatMap((end, j) => {
        const v: string = s.between[j], kind = v === 'sunset' || v === 'sunrise' ? v : 'time';
        const out = [this.select(`${id}-${end}`, j ? t('to') : t('from'), [['sunset', t('sunset')], ['sunrise', t('sunrise')], ['time', t('a time')]], kind,
          (k) => { s.between[j] = k === 'time' ? (j ? '23:00' : '07:00') : k; this.edited(); })];
        if (kind === 'time') out.push(this.input(`${id}-${end}-time`, t('Time'), v, (x) => { s.between[j] = x; this.edited(); }, { type: 'time' }));
        return out;
      });
    }
    if (s.dark !== undefined) {
      return [...this.place(`${id}-place`, t('Dark in'), ix, cat, 'dark', s.dark, (v) => { s.dark = v; delete s.sensor; }),
        this.input(`${id}-below`, t('Below (lux)'), String(s.below), (v) => { s.below = Number(v.replace(',', '.')); this.edited(); }, { inputmode: 'decimal' })];
    }
    return [h('p', {}, s.nobody_home ? t('nobody is home') : t('someone is home'))];
  }

  private actionRow(ix: ModelIndex, cat: Map<string, string>, s: any, i: number): HTMLElement[] {
    const id = `action-${i}`, verbs: [string, string][] = [['turn_on', t('turn on')], ['turn_off', t('turn off')], ['toggle', t('toggle')]];
    const verb = verbs.find(([k]) => s[k] !== undefined)?.[0] ?? 'turn_on';
    const out = [this.select(`${id}-verb`, t('Do'), verbs, verb, (v) => {
      s[v] = s[verb]; if (v !== verb) delete s[verb];
      if (v === 'toggle') delete s.for;
      if (v !== 'turn_on') delete s.brightness;
      this.edited();
    })];
    const targets: string[] = [s[verb]].flat();
    const put = (j: number, ref: string) => { targets[j] = ref; s[verb] = targets.length === 1 ? targets[0] : targets; };
    targets.forEach((ref, j) => out.push(...this.place(`${id}-place${j ? `-${j}` : ''}`, t('What'), ix, cat, 'target', ref, (v) => put(j, v))));
    if (verb !== 'toggle') out.push(this.minutes(`${id}-for`, t('For (minutes)'), s.for, (v) => { if (v) s.for = v; else delete s.for; }));
    if (verb === 'turn_on') out.push(this.input(`${id}-brightness`, t('Brightness (%)'), s.brightness === undefined ? '' : String(s.brightness), (v) => {
      if (v) s.brightness = Number(v); else delete s.brightness;
      this.edited();
    }, { inputmode: 'numeric' }));
    return out;
  }

  // --- what it means, trying it, taking it away -------------------------------------------------------
  private result(ix: ModelIndex, cat: Map<string, string>, rule: Resolved, open: boolean, wrong: boolean, words: (ref: string) => string, entityWords: (entity: string) => string): (HTMLElement | null)[] {
    const d = this.draft;
    const blank = draftRefs(d).some((r) => !r.ref);
    const list = (entities: unknown[]) => [...new Set(entities.flat().filter((e): e is string => typeof e === 'string' && e !== 'zone.home'))].map(entityWords).join(', ');
    const watches = list([...(rule.automation.triggers as any[]).map((x) => x.entity_id ?? []), ...(rule.automation.conditions as any[]).map((c) => c.entity_id ?? [])]);
    const switches = list((rule.automation.actions as any[]).map((a) => a.target?.entity_id ?? []));
    const save = this.button('save', this.from ? t('Save changes') : t('Save the draft'), () => void this.save());
    save.disabled = open || !this.dirtyOrNew;
    const out: (HTMLElement | null)[] = [this.said(),
      blank ? h('p', { class: 'muted' }, t('Choose what starts it and what it does.')) : null,
      h('div', { class: 'auto-means', 'data-auto': 'means' },
        ...[watches ? h('p', {}, h('b', {}, t('Watches: ')), watches) : '', switches ? h('p', {}, h('b', {}, t('Switches: ')), switches) : '']),
      this.store ? h('div', { class: 'auto-row' }, save) : null];
    if (open || wrong) return out;
    const yaml = this.yaml(rule), house = this.host.ed.source?.name ?? 'house.yaml', name = this.from?.name;
    return [...out, ...this.tryOut(ix, cat, rule, words), h('h6', {}, t('Take it to Home Assistant')),
      this.fold('yaml', t('Show as YAML'), h('pre', { class: 'auto-yaml', tabindex: '0', 'data-auto': 'yaml-text' }, yaml), h('div', { class: 'auto-row' },
        this.button('copy', t('Copy YAML'), () => void this.copy(yaml)),
        this.button('download', t('Download YAML'), () => download(`${d.name}.yaml`, yaml)),
        this.button('save-file', t('Save draft file'), () => download(`${d.name}.draft.yaml`, draftYaml(d)))),
        h('p', { class: 'muted' }, t('The YAML is for automations.yaml in Home Assistant. Read it before you use it.'))),
      this.fold('install', t('How to install it'), h('p', {}, t('The editor never installs anything. You do it yourself, in two steps, on the command line:')),
        ...(name && !this.dirty ? [
          h('ol', {}, h('li', {}, t('Read the rule. The answer ends with a review code.'), h('code', {}, `home-studio automation ${house} resolve ${name}`)),
            h('li', {}, t('Write the rule you read to a file. It then says how to add it in Home Assistant.'), h('code', {}, `home-studio automation ${house} install ${name} --reviewed <${t('code')}>`)))]
          : [h('p', { class: 'muted' }, this.store ? t('Save the draft first, then the commands are shown here.') : t('The draft must be saved in the house’s folder first.'))]))];
  }

  private get dirtyOrNew(): boolean { return !this.from || this.dirty; }

  private said(): HTMLElement | null {
    return this.note ? h('p', { class: 'auto-note', role: 'status', 'data-auto': 'note' }, this.note) : null;
  }

  private entityWords(ix: ModelIndex, cat: Map<string, string>): (entity: string) => string {
    const by = new Map<string, string>();
    for (const x of ix.things.values()) for (const e of x.entities) if (!by.has(e)) by.set(e, cat.get(x.id) ?? x.name);
    return (e) => by.get(e) ?? e.replace(/^[a-z_]+\./, '').replace(/_/g, ' ');
  }

  private yaml(rule: Resolved): string {
    return '# A draft made in Home Studio. It is not installed anywhere: check it before adding it to Home Assistant.\n' + automationYaml(rule);
  }

  private async copy(text: string): Promise<void> {
    try { await navigator.clipboard.writeText(text); this.note = t('Copied.'); this.draw(); }
    catch {                                               // no clipboard here: marked, to be copied by hand
      const pre = this.body.querySelector('[data-auto=yaml-text]');
      if (pre) getSelection()?.selectAllChildren(pre);
    }
  }

  private openText(text: string): void {
    const at = this.index();
    if (!at) return;
    const got = this.read(text, 'automation');
    if ('why' in got) { this.note = got.why; this.draw(); return; }
    canonicalize(got.draft, at.ix);
    void this.adopt(got.draft);
  }

  private tryOut(ix: ModelIndex, cat: Map<string, string>, rule: Resolved, words: (ref: string) => string): HTMLElement[] {
    const s = this.situation;
    const out: HTMLElement[] = [h('h6', {}, t('Try it'))];
    const triggers = rule.automation.triggers as any[], conditions = rule.automation.conditions as any[];
    if (triggers.length > 1) out.push(this.select('try-trigger', t('Starting with'), triggers.map((_, i) => [String(i), t('“When” number {n}', { n: i + 1 })]), String(s.trigger), (v) => { s.trigger = Number(v); this.edited(); }));
    if (conditions.some((c) => c.entity_id === 'zone.home')) {
      const box = h('input', { type: 'checkbox', 'data-auto': 'try-home' }) as HTMLInputElement;
      box.checked = s.home;
      box.onchange = () => { s.home = box.checked; this.edited(); };
      out.push(h('label', { class: 'r' }, box, ' ', t('Someone is home')));
    }
    if (conditions.some((c) => c.condition === 'numeric_state' && c.entity_id !== 'zone.home')) {
      out.push(this.input('try-lux', t('Light level there (lux)'), String(s.lux), (v) => { s.lux = Number(v.replace(',', '.')) || 0; this.edited(); }, { inputmode: 'decimal' }));
    }
    const sim = this.host.sim();
    if (sim && (triggers.some((x) => x.trigger === 'sun') || rule.periods.some(Boolean))) {
      const sun = this.sunOn(sim);
      out.push(h('p', { class: 'muted', 'data-auto': 'try-sun' }, sunLine(sim.settings.date, sun, sun.located)));
    }
    out.push(h('p', { class: 'muted' }, t('At the date and time in “Sun and time”. A clock or sun start uses its own time.')),
      h('div', { class: 'auto-row' }, this.button('try', t('Try it in the house'), () => this.play(ix, cat, rule, words)),
        ...(this.before ? [this.button('stop', t('Put the house back'), () => { this.restore(); this.draw(); })] : [])));
    if (this.lines.length) {
      out.push(h('ol', { class: 'auto-lines', 'data-auto': 'lines' }, ...this.lines.map((l, i) => {
        const b = this.button(`line-${i}`, l.text, () => { this.stopPlaying(); this.show(i); });
        b.classList.toggle('on', i === this.shown);
        b.dataset.kind = l.kind;
        return h('li', {}, b);
      })));
      out.push(this.compared(ix, cat, rule));
    }
    return out;
  }

  /** The generated rule's actions beside what the try-out did. */
  private compared(ix: ModelIndex, cat: Map<string, string>, rule: Resolved): HTMLElement {
    const names = this.entityWords(ix, cat), rows = compare(rule, this.lines, names), sim = this.host.sim();
    const all = rows.every((r) => r.same), none = rows.every((r) => r.at === null);
    const unseen = [...new Set(this.lines.flatMap((l) => l.switches.map((x) => x.entity)))].filter((e) => !sim?.state(e)).map(names);
    return h('div', { class: 'auto-compare', 'data-auto': 'compare' },
      h('p', {}, all ? t('The try-out did everything the rule says:') : none ? t('The rule did nothing this time. It says:') : t('The try-out did not do all the rule says:')),
      h('ul', {}, ...rows.map((r) => h('li', { 'data-same': String(r.same) }, `${r.same ? '✓' : '–'} ${r.rule}`, h('small', {}, r.same ? ` ${r.at}` : ` ${t('not done')}`)))),
      ...(unseen.length ? [h('p', { class: 'muted' }, t('Not drawn in the house: {list}', { list: unseen.join(', ') }))] : []));
  }

  /** Sunrise and sunset on the panel's date: the house's own, or as at the assumed place of "Sun and time". */
  private sunOn(sim: SimulatedStates): { sunrise: string; sunset: string; located: boolean } {
    const own = sunSite(docHouse(this.host.ed)?.site), { latitude, longitude, timeZone } = sim.place;
    const day = sunDay(own ?? { latitude, longitude, tz: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone }, sim.settings.date);
    return { sunrise: sunHhmm(day.sunrise), sunset: sunHhmm(day.sunset), located: !!own };
  }

  private play(ix: ModelIndex, cat: Map<string, string>, rule: Resolved, words: (ref: string) => string): void {
    this.restore();
    this.host.starting();
    const sim = this.host.sim();
    if (!sim) return;
    const { date, minutes } = sim.settings, { sunrise, sunset } = this.sunOn(sim);
    const input = scenario(rule.automation, { date, minutes, sunrise, sunset, ...this.situation });
    const report = simulate(rule.automation, input, { names: rule.names });
    this.lines = timeline(report, input, rule, this.draft, this.entityWords(ix, cat), words);
    this.before = new Map(Object.entries(sim.snapshot()).map(([id, x]) => [id, { state: x.state, attributes: x.attributes }]));
    this.startTime = sim.settings;
    // the things it switches start off (or on, for a rule that turns them off), so the change is seen
    for (const a of rule.automation.actions as any[]) {
      if (a.delay !== undefined) break;
      const on = String(a.action).endsWith('turn_off');
      for (const e of a.target.entity_id as string[]) sim.toggle(e, on);
    }
    this.base = new Map(Object.entries(sim.snapshot()).map(([id, x]) => [id, { state: x.state, attributes: x.attributes }]));
    let i = 0;
    const next = () => {
      this.show(i++);
      if (i < this.lines.length) this.timer = window.setTimeout(next, WAIT_STEP);
    };
    if (this.lines.length) next(); else { this.host.changed(); this.draw(); }
  }

  private base: Map<string, { state: string; attributes: Record<string, unknown> }> = new Map();
  private startTime: { date: string; minutes: number } | null = null;

  /** The house as it is after line `n`: its states and its time of day. */
  private show(n: number): void {
    const sim = this.host.sim();
    if (!sim || !this.lines[n]) return;
    this.shown = n;
    this.badge.hidden = false;
    this.badge.replaceChildren(h('b', {}, t('Simulation')), ' ', this.lines[n]!.text, h('small', {}, t('Nothing changes in the real house.')));
    this.host.stage()?.append(this.badge);
    sim.update({ date: this.lines[n]!.at.slice(0, 10), minutes: Number(this.lines[n]!.at.slice(11, 13)) * 60 + Number(this.lines[n]!.at.slice(14, 16)) });
    for (const [id, x] of this.base) if (!id.startsWith('sun.') && !id.startsWith('weather.') && sim.state(id)?.state !== x.state) sim.set(id, x.state, x.attributes);
    for (const l of this.lines.slice(0, n + 1)) {
      for (const s of l.switches) {
        const cur = sim.state(s.entity);
        if (cur) sim.set(s.entity, s.on ? 'on' : 'off', s.brightness ? { ...cur.attributes, brightness: Math.round(s.brightness * 2.55) } : cur.attributes);
      }
    }
    this.host.changed();
    this.draw();
  }

  private stopPlaying(): void {
    window.clearTimeout(this.timer);
    this.timer = 0;
  }

  /** End a try-out: the states and the time as they were. */
  private restore(): void {
    this.stopPlaying();
    const sim = this.host.sim();
    if (this.before && sim) {
      if (this.startTime) sim.update({ date: this.startTime.date, minutes: this.startTime.minutes });
      for (const [id, x] of this.before) if (!id.startsWith('sun.') && !id.startsWith('weather.')) sim.set(id, x.state, x.attributes);
      this.host.changed();
    }
    this.before = null;
    this.badge.hidden = true;
    this.lines = [];
    this.shown = -1;
  }
}
