// Render's "Automation draft" (#429): write or pick a simple automation about things in the house, see what it
// means (with a question when a name fits several), try it in the simulated house (what turns on, when, in time
// order), and copy or download the YAML for Home Assistant. A draft: nothing is ever sent anywhere, nothing is
// written to the house file, and it lives only while Render is open (save it to a file to keep it). Drafts made by
// the command line or the chat agent (`home-studio automation`) open here too. The logic is in automation-try.ts.

import { parse } from 'yaml';
import { automationYaml, canonicalize, draftYaml, modelIndex, readDraft, resolveDraft, type Draft, type ModelIndex, type Resolved } from '../core/automation-draft.ts';
import { simulate } from '../core/automation-sim.ts';
import { sunTimes, zonedMinutes, zonedTime } from '../core/solar.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { download } from './files.ts';
import type { SimulatedStates } from './render-sim.ts';
import { catalogue, choices, emptyDraft, examples, pick, problemText, scenario, slug, timeline, type Field, type Line } from './automation-try.ts';
import { hhmm } from './render-sun.ts';
import { t } from './i18n.ts';

export interface AutomationHost {
  ed: Editor;
  sim(): SimulatedStates | null;
  /** Before states are shown: a season would hide them. */
  starting(): void;
  /** The simulated states changed by a try-out: the panel's boxes follow. */
  changed(): void;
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

  constructor(private host: AutomationHost) {
    this.body = h('div', {});
    this.el = h('details', { class: 'render-sec render-auto' },
      h('summary', {}, h('h5', {}, t('Automation draft'))), this.body) as HTMLDetailsElement;
    this.el.addEventListener('toggle', () => { if (this.el.open) this.draw(); });
  }

  dispose(): void { this.stopPlaying(); }

  /** The house is about to show something else (a new build, a season, Live): end the try-out. */
  reset(): void {
    this.restore();
    if (this.el.open) this.draw();
  }

  /** The person chose a date or time themselves: it stays when the try-out ends. */
  timeChosen(): void {
    this.stopPlaying();
    this.startTime = null;
    this.reset();
  }

  private index(): { ix: ModelIndex; cat: Map<string, string> } | null {
    const house = this.host.ed.house;
    if (!house) return null;
    const ix = modelIndex(house, this.host.ed.raw);
    return { ix, cat: catalogue(ix) };
  }

  /** The rule, when every name in the draft means one thing. */
  private resolve(ix: ModelIndex): Resolved | null {
    const d = this.draft;
    const refs = [...d.trigger.flatMap((s) => [s.motion, s.occupied, s.vacant, s.opened, s.closed, s.pressed]), ...d.conditions.flatMap((c) => [c.dark, c.sensor]),
      ...d.actions.flatMap((a) => [a.turn_on, a.turn_off, a.toggle].flat())].filter((x) => x !== undefined) as string[];
    if (refs.some((x) => !ix.things.has(x) && !d.names?.[x])) return null;
    d.name = slug(d.title ?? '');
    return resolveDraft(this.host.ed.house!, this.host.ed.raw, d, ix);
  }

  /** Something in the draft changed: the try-out shown is of the old one. */
  private edited(): void {
    this.note = '';
    this.restore();
    this.draw();
  }

  private draw(): void {
    const at = this.index();
    if (!at) return;
    const focused = this.body.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.auto : undefined;
    this.lists = 0;
    const { ix, cat } = at, d = this.draft;
    const rule = this.resolve(ix);

    const starts = examples(ix, cat);
    const from = this.select('start', t('Start from'), [['', t('Choose…')], ['empty', t('An empty draft')], ...starts.map((x, i) => [String(i), x.label] as [string, string])], '', (v) => {
      if (!v) return;
      this.draft = v === 'empty' ? emptyDraft() : structuredClone(starts[Number(v)]!.draft);
      this.situation.trigger = 0;
      this.edited();
    });
    const file = h('input', { type: 'file', accept: '.yaml,.yml,.json', hidden: '', 'data-auto': 'file' }) as HTMLInputElement;
    file.onchange = () => { const f = file.files?.[0]; if (f) void f.text().then((text) => this.open(text)); };
    const openFile = this.button('open', t('Open a draft file…'), () => file.click());
    const title = this.input('title', t('Name'), d.title ?? '', (v) => { if (v) d.title = v; else delete d.title; this.edited(); });

    const rows = (kind: 'trigger' | 'conditions' | 'actions', draw: (s: any, i: number) => HTMLElement[]) => d[kind].map((s, i) => {
      const row = h('div', { class: 'auto-row', 'data-row': `${kind}-${i}` }, ...draw(s, i));
      if (kind === 'conditions' || d[kind].length > 1) {
        row.append(this.button(`remove-${kind}-${i}`, t('Remove'), () => { d[kind].splice(i, 1); this.situation.trigger = 0; this.edited(); }));
      }
      return row;
    });

    this.body.replaceChildren(...[
      h('p', { class: 'render-live-notice', 'data-auto': 'draft-mark' }, t('A draft. Nothing is sent to Home Assistant.')),
      h('div', { class: 'auto-row' }, from, openFile, file),
      title,
      h('h6', {}, t('When')),
      ...rows('trigger', (s, i) => this.triggerRow(ix, cat, s, i)),
      this.button('add-trigger', t('Or when…'), () => { d.trigger.push({ motion: '' }); this.edited(); }),
      h('h6', {}, t('Only if')),
      ...rows('conditions', (s, i) => this.conditionRow(ix, cat, s, i)),
      this.addCondition(),
      h('h6', {}, t('Then')),
      ...rows('actions', (s, i) => this.actionRow(ix, cat, s, i)),
      this.button('add-action', t('And also…'), () => { d.actions.push({ turn_on: '' }); this.edited(); }),
      h('div', { class: 'auto-result' }, ...this.result(ix, cat, rule).filter((x) => x !== null)),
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
    const out: HTMLElement[] = [el, list];
    if (ref && !known && !removed) {
      const got = pick(ix, cat, field, ref);
      if (!('id' in got)) {
        const entries = 'ask' in got ? got.ask : got.none;
        out.push(h('div', { class: 'auto-ask', role: 'group' },
          h('p', {}, 'ask' in got ? t('Which “{text}” do you mean?', { text: ref }) : t('Nothing here is called “{text}”.', { text: ref })),
          ...entries.map((e) => this.button(`${id}-pick`, e.label, () => { set(e.id); this.edited(); }))));
      }
    }
    return out;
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
  private result(ix: ModelIndex, cat: Map<string, string>, rule: Resolved | null): (HTMLElement | null)[] {
    const d = this.draft;
    const filled = [...d.trigger.map((s) => Object.values(s)[0]), ...d.actions.map((a) => a.turn_on ?? a.turn_off ?? a.toggle), ...d.conditions.map((c) => c.dark ?? true)].flat().every((v) => v !== '');
    if (!filled) return [this.said(), h('p', { class: 'muted' }, t('Choose what starts it and what it does.'))];
    if (!rule) return [this.said()];                      // a question above waits for an answer
    const words = (ref: string) => cat.get(ref) ?? d.names?.[ref] ?? ref;
    const entityWords = this.entityWords(ix, cat);
    const problems = [...new Set(rule.problems.map((p) => problemText(p, p.ref ? (cat.get(p.ref) ?? d.names?.[p.ref] ?? entityWords(p.ref)) : t('The draft'))))];
    const list = (entities: unknown[]) => [...new Set(entities.flat().filter((e): e is string => typeof e === 'string' && e !== 'zone.home'))].map(entityWords).join(', ');
    const watches = list([...(rule.automation.triggers as any[]).map((x) => x.entity_id ?? []), ...(rule.automation.conditions as any[]).map((c) => c.entity_id ?? [])]);
    const switches = list((rule.automation.actions as any[]).map((a) => a.target?.entity_id ?? []));
    const out: (HTMLElement | null)[] = [this.said(),
      h('div', { class: 'auto-means', 'data-auto': 'means' },
        ...[watches ? h('p', {}, h('b', {}, t('Watches: ')), watches) : '', switches ? h('p', {}, h('b', {}, t('Switches: ')), switches) : '']),
      problems.length ? h('ul', { class: 'auto-problems', 'data-auto': 'problems' }, ...problems.map((p) => h('li', {}, p))) : null];
    if (!rule.ok) return out;
    return [...out, ...this.tryOut(ix, cat, rule, words), h('div', { class: 'auto-row' },
      this.button('copy', t('Copy YAML'), () => void this.copy(this.yaml(rule))),
      this.button('download', t('Download YAML'), () => download(`${d.name}.yaml`, this.yaml(rule))),
      this.button('save', t('Save draft file'), () => download(`${d.name}.draft.yaml`, draftYaml(d)))),
      h('p', { class: 'muted' }, t('The YAML is for automations.yaml in Home Assistant. Read it before you use it.'))];
  }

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
    catch {
      // no clipboard here: show it to be copied by hand
      const box = h('textarea', { class: 'auto-yaml', readonly: '', rows: '12', 'aria-label': 'YAML' }) as HTMLTextAreaElement;
      box.value = text;
      this.body.append(box);
      box.select();
    }
  }

  private open(text: string): void {
    const at = this.index();
    if (!at) return;
    let value: unknown;
    try { value = parse(text); } catch { value = null; }
    const { draft, problems } = readDraft(value, 'automation');
    if (problems.length) this.note = t('That file is not an automation draft this can show.');
    else {
      canonicalize(draft, at.ix);
      this.restore();
      this.draft = draft;
      this.situation.trigger = 0;
      this.note = '';
    }
    this.draw();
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
    }
    return out;
  }

  private play(ix: ModelIndex, cat: Map<string, string>, rule: Resolved, words: (ref: string) => string): void {
    this.restore();
    this.host.starting();
    const sim = this.host.sim();
    if (!sim) return;
    const { date, minutes } = sim.settings, { latitude, longitude, timeZone } = sim.place;
    const tz = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const times = sunTimes(new Date(zonedTime(date, 0, tz)), latitude, longitude);
    const clock = (at: Date | null, or: string) => (at ? hhmm(Math.round(zonedMinutes(at.getTime(), tz))) : or);
    const input = scenario(rule.automation, { date, minutes, sunrise: clock(times.sunrise, '06:00'), sunset: clock(times.sunset, '18:00'), ...this.situation });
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
    this.lines = [];
    this.shown = -1;
  }
}
