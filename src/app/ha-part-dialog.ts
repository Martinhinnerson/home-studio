// The Home Assistant dialog (#812; docs/ha-connection.md, "Keep a house in step"): this computer, the draft in Home Assistant
// and what is published, and what brings them in step. Each step shows its list first and does nothing before its button;
// that button sends the fingerprint of what was shown (house-ha-api.ts), so anything that changed since is shown anew.
// The lists are made here, from the two texts, in the person's language and units. Names go in as text, never as HTML.
import { parse } from 'yaml';
import { certaintyCheck, findMarked } from '../core/certainty.ts';
import { changeGroups, changeLine, changesAt, changeList, type ChangeList } from './change-list.ts';
import type { Editor } from './editor.ts';
import type { HaAlong, HaOther, HaPartStatus, HaPreview, HaStays } from './house-ha-api.ts';
import { fileKey, type HouseFile } from '../core/ha-files.ts';
import { actsOf, afterSaveWords, beforePublish, differsWords, filesNote, leftWords, namedText, otherWords, refusedWords, rows, sizeText, verdict, whenWords, type Act } from './ha-part-words.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { QUANTITY } from './panel-history.ts';
import { named } from './rule-words.ts';
import { HaRefused, type ServerHandle } from './server-house.ts';

export interface HaDialogOptions {
  save: () => Promise<void>; look: () => Promise<void>; files: () => void; settings: () => Promise<unknown>;
  told: (s: HaPartStatus) => void; from: HTMLElement;
  /** the choice to send the draft after each Save (#816) */
  after: { on: () => boolean; turn: (on: boolean) => void };
  /** what was just done, said above where they stand now */
  done?: string;
}
type Child = Node | string | null | false | undefined;
const p = (text: string, cls = '') => h('p', cls ? { class: cls } : {}, text);
const LABEL: Record<Act, () => string> = {
  differs: () => t('What differs…'), publish: () => t('Publish…'), fetch: () => t('Fetch from Home Assistant…'), send: () => t('Send to the draft…'), combine: () => t('Combine both…'),
};
const empty: ChangeList = { changes: [], ids: 0 };
const listOf = (from: string | null, to: string | null): ChangeList | null => {
  if (from === null || to === null) return null;
  try { return changeList(from, to); } catch { return null; }
};
const count = (l: ChangeList) => tn(l.changes.length, '{n} change', '{n} changes');

/** Changed, Added and Removed; what is in one room stands together. */
function changesView(l: ChangeList | null, none = t('No thing in the house differs.')): HTMLElement {
  if (!l) return p(t('What differs cannot be listed, because one of the two cannot be read.'));
  const sorted = { ...l, changes: [...l.changes].sort((a, b) => (a.where < b.where ? -1 : a.where > b.where ? 1 : 0)) };
  const box = h('div', { class: 'ha-changes' });
  for (const g of changeGroups(sorted)) box.append(h('h4', {}, g.title), h('ul', { 'data-changes': g.op }, ...g.lines.map((x) => h('li', {}, x))));
  if (!l.changes.length) box.append(p(l.ids ? tn(l.ids, 'Only a name used inside the file differs, for {n} thing.', 'Only names used inside the file differ, for {n} things.') : none));
  return box;
}

/** "Outer wall south · Length: 8.00 m → 7.50 m", for each "<id>:<quantity>" that differs between the two houses. */
function measureWords(ids: readonly string[], here: string, others: readonly (string | null)[]): Map<string, string> {
  const raw = parse(here), out = new Map<string, string>();
  for (const other of others) {
    if (other === null) continue;
    try {
      const r = certaintyCheck(raw, parse(other)), what = (id: string) => { const m = findMarked(raw, id); const w = m && m.kind !== 'wall' ? String(m.value?.name ?? m.value?.key ?? id) : named(raw, id); return w.charAt(0).toUpperCase() + w.slice(1); };
      for (const v of r.violations) { const k = `${v.id}:${v.quantity}`; if (!out.has(k)) out.set(k, `${what(v.id)} · ${QUANTITY[v.quantity] ?? v.quantity}: ${v.why === 'changed' ? `${v.from} → ${v.to}` : t('no longer confirmed')}`); }
      for (const d of r.deleted) for (const q of d.confirmed) { const k = `${d.id}:${q}`; if (!out.has(k)) out.set(k, `${what(d.id)} · ${QUANTITY[q] ?? q}: ${t('taken away')}`); }
    } catch { /* the plain names below */ }
  }
  return new Map(ids.map((k) => [k, out.get(k) ?? k.replace(/:([^:]*)$/, (_, q) => ` · ${QUANTITY[q] ?? q}`)]));
}

type Files = HaPreview['files'];
const items = (lines: string[], name = '') => h('ul', name ? { 'data-files': name } : {}, ...lines.map((x) => h('li', {}, x)));
const withSize = (f: HouseFile, side: 'here' | 'there') => t('{file} ({size})', { file: f.path, size: sizeText(f[side]) });
/** What a step leaves where it is, and why. */
function leftView(files: Files, step: 'send' | 'fetch' | 'publish'): Child[] {
  const left = [...(files?.list ?? []).map((f) => leftWords(f, step)).filter(Boolean), ...(step === 'fetch' ? files?.refused ?? [] : []).map((file) => t('{file}: may not be written here, so it is not fetched', { file }))];
  return files?.supported && left.length ? [h('h4', {}, t('Files that stay where they are')), items(left, 'left')] : [];
}
/** This Home Assistant is older than the files of a house. */
const tooOld = (files: Files): Child[] => (files && !files.supported ? [h('h4', {}, t('Home Assistant cannot keep these yet')), p(t('Update the Home Studio integration in Home Assistant to have the house’s pictures and models there too. The house itself goes without them:')), items(files.list.map((f) => f.path), 'old')] : []);

function filesView(a: HaAlong | undefined, stays: HaStays | undefined, files: Files): Child[] {
  const out: Child[] = [], sent = files?.supported ? files.list.filter((f) => f.state === 'not-there' || f.state === 'differs') : [], same = files?.supported ? files.list.filter((f) => f.state === 'same').length : 0;
  if (a || sent.length || same) out.push(h('h4', {}, t('Files that go along')), h('ul', { 'data-files': 'sent' }, ...sent.map((f) => h('li', {}, f.state === 'differs' ? t('{file} ({size}): replaces the one there', { file: f.path, size: sizeText(f.here) }) : withSize(f, 'here'))),
    ...(same ? [h('li', {}, tn(same, '{n} picture or model is there already', '{n} pictures and models are there already'))] : []), ...(a ? [h('li', {}, {
    sent: t('{file} (the neighbouring buildings)', { file: a.name }), same: t('{file} (the neighbouring buildings): already there', { file: a.name }),
    missing: t('{file} (the neighbouring buildings): not found beside the house, so it is not sent', { file: a.name }),
    unsupported: t('{file} (the neighbouring buildings): this Home Assistant is too old to keep it', { file: a.name }), fetched: '', kept: '',
  }[a.how])] : [])));
  out.push(...leftView(files, 'send'), ...tooOld(files), ...staysView(stays));
  return out;
}
/** The person was asked and said yes: the list and its button stand only after that. */
const sure = (v: HaPreview) => (v.other ? { thisOne: true } : {});
const whichView = (o: HaOther) => h('dl', { class: 'ha-which' }, h('dt', {}, t('Last in step with')), h('dd', {}, namedText(o.was)), h('dt', {}, t('Set up now')), h('dd', {}, namedText(o.now)));
function staysView(stays: HaStays | undefined): Child[] {
  if (!stays) return [];
  const stay = [stays.designs ? tn(stays.designs, '{n} design', '{n} designs') : '', stays.history ? t('the history') : '', stays.records ? t('your private records') : ''].filter(Boolean);
  return stay.length ? [h('h4', {}, t('Stays on this computer')), p(stay.join(', '))] : [];
}

export function openHaPart(ed: Editor, house: ServerHandle | null, o: HaDialogOptions): void {
  document.getElementById('ha-part')?.remove();
  const title = h('h2', { id: 'ha-part-title', tabindex: '-1' }), where = h('span', { class: 'ha-host' }), body = h('div', { class: 'ha-body' }), acts = h('div', { class: 'actions' });
  const note = h('p', { class: 'ha-note', role: 'status', 'aria-live': 'polite' });
  const dialog = h('dialog', { id: 'ha-part', class: 'sheet-dialog ha-part', 'aria-labelledby': 'ha-part-title' }, h('header', {}, title, where), note, body, acts) as HTMLDialogElement;
  let turn = 0, status: HaPartStatus | null = null;
  dialog.onkeydown = dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onclose = () => { turn++; dialog.remove(); (o.from.isConnected && o.from.offsetWidth ? o.from : document.getElementById('file-button'))?.focus(); };

  const button = (label: string, act: string, run: () => void, cls = '') => {
    const b = h('button', { type: 'button', 'data-ha': act, ...(cls ? { class: cls } : {}) }, label) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  const close = (label = t('Close')) => button(label, 'close', () => dialog.close());
  const back = () => button(t('Back'), 'back', () => void overview());
  /** One step: `focus` is where the keyboard starts; a step that waits keeps only Close. */
  function step(o: { title: string; note?: string; tone?: 'act' | 'bad' | ''; body?: Child[]; acts: HTMLElement[]; focus?: HTMLElement; busy?: boolean }): void {
    title.textContent = o.title;
    where.textContent = status?.host ?? '';
    note.textContent = o.note ?? '';
    note.className = `ha-note${o.tone ? ` ${o.tone}` : ''}`;
    body.replaceChildren(...(o.body ?? []).filter((x): x is Node | string => !!x));
    body.scrollTop = 0;
    acts.replaceChildren(...o.acts);
    dialog.setAttribute('aria-busy', String(!!o.busy));
    (o.focus ?? title).focus();
  }
  const wait = (name: string, words: string) => step({ title: name, note: words, acts: [close()], busy: true });
  /** The answer, or null when the dialog went on or was closed meanwhile; a refusal is said, with a way on. */
  async function asked<T>(route: string, more: object): Promise<T | null> {
    const n = ++turn;
    try {
      const v = await house!.ha(route, { ...more, ...(route === '/status' ? {} : { base: await house!.holds() }) });
      return n === turn ? v : null;
    } catch (e) {
      if (n !== turn) return null;
      const r = e instanceof HaRefused ? e : new HaRefused('');
      if (!(e instanceof HaRefused)) console.warn(e);
      if (r.code === 'file') void o.look();
      const look = button(t('Look again'), 'again', () => void overview(), 'primary');
      step({ title: 'Home Assistant', note: refusedWords(r.code, r.why), tone: 'bad', acts: [close(), ...(r.why === 'not-set-up' || r.why === 'token-refused' ? [settings()] : []), look], focus: look });
      return null;
    }
  }
  const settings = () => button(t('Connection settings…'), 'settings', () => { dialog.close(); void o.settings().then(() => openHaPart(ed, house, { ...o, done: '' })); });

  // ---- the three copies ----------------------------------------------------------------------------------------------
  async function overview(done = ''): Promise<void> {
    if (!house) return elsewhere();
    wait('Home Assistant', t('Looking at Home Assistant…'));
    const s = await asked<HaPartStatus>('/status', { more: true, auto: true });
    if (!s) return;
    status = s;
    o.told(s);
    const list = h('ul', { class: 'ha-rows' }, ...rows(s).map((r) => h('li', {}, h('div', {}, h('strong', {}, r.title), h('span', { class: 'ha-what' }, r.what), ...(r.when ? [h('span', {}, r.when)] : []), ...(r.by ? [h('span', { class: 'ha-what ha-by' }, r.by)] : [])),
      ...(r.badge ? [h('span', { class: r.strong ? 'ha-badge strong' : 'ha-badge' }, r.badge)] : []))));
    if (s.state === 'not-reachable') {
      const again = button(t('Look again'), 'again', () => void overview(), s.unreachable === 'not-set-up' ? '' : 'primary'), set = settings();
      if (s.unreachable === 'not-set-up') set.classList.add('primary');
      return step({ title: 'Home Assistant', note: verdict(s), tone: 'act', body: [list, s.unreachable !== 'not-set-up' && afterSave(s)], acts: [close(), ...(s.unreachable === 'not-set-up' ? [set] : [set, again])], focus: s.unreachable === 'not-set-up' ? set : again });
    }
    const { acts: can, main } = actsOf(s), unsaved = ed.dirty;
    const go: Record<Act, () => void> = { differs: () => void differs(), send: () => void send(), fetch: () => void fetchIt(), combine: () => void combine(), publish: () => void publish() };
    const buttons = can.map((a) => { const b = button(LABEL[a](), a, go[a], a === main && !unsaved ? 'primary' : ''); b.disabled = unsaved && a !== 'differs'; return b; });
    const save = unsaved ? button(t('Save first'), 'save', () => void saveFirst(), 'primary') : null;
    step({ title: 'Home Assistant', note: [done, verdict(s)].filter(Boolean).join(' '), tone: s.state === 'in-step' ? '' : 'act',
      body: [s.other && whichView(s.other), s.movedFrom && p(t('The same Home Assistant as when this house was last in step, then at {host}.', { host: s.movedFrom }), 'ha-moved'),
        unsaved && p(t('You have changes that are not saved yet. Save first: only the saved house is sent or published, and nothing is fetched over unsaved changes.'), 'ha-unsaved'), list, filesNote(s) && p(filesNote(s), 'ha-files'),
        can.length > 0 && p(t('Sending changes the draft only. Publishing changes what the household sees.'), 'muted'), afterSave(s)],
      acts: [close(), ...buttons, ...(save ? [save] : [])], focus: save ?? buttons.find((b) => b.classList.contains('primary')) });
  }
  /** The choice of this house: off at first. What it does now is said beneath it, and only while it is on. */
  function afterSave(s: HaPartStatus): HTMLElement {
    const c = h('input', { type: 'checkbox', id: 'ha-after-save', 'aria-describedby': 'ha-after-save-more' }) as HTMLInputElement, now = p('', 'ha-after-now');
    const say = () => { now.textContent = c.checked ? afterSaveWords(s) : ''; };
    c.checked = o.after.on();
    c.onchange = () => { o.after.turn(c.checked); c.checked = o.after.on(); say(); o.told(s); };
    say();
    now.setAttribute('role', 'status');
    return h('div', { class: 'ha-locked ha-after' }, h('label', {}, c, ' ', t('Send to the draft after each Save')),
      h('p', { id: 'ha-after-save-more', class: 'muted' }, t('For this house, in this browser. It never publishes, and it never replaces anything changed in Home Assistant.')), now);
  }
  async function saveFirst(): Promise<void> {
    dialog.close();                        // Save may have a question of its own
    await o.save();
    if (!ed.dirty) openHaPart(ed, house, { ...o, done: '' });
  }
  /** Not a house the local server writes: where it can be done. */
  function elsewhere(): void {
    step({ title: 'Home Assistant', note: t('This is done in the editor on your own computer, for a house in a folder: start it with “bun run dev” and the house’s folder. Or open Home Studio inside Home Assistant.'), acts: [close()] });
  }
  /** Unsaved edits made while a list was open are never written over. */
  const saved = () => { if (ed.dirty) void overview(); return !ed.dirty; };

  async function preview(what: string, more: object = {}, words = t('Looking at what differs…')): Promise<HaPreview | null> {
    wait('Home Assistant', words);
    return asked<HaPreview>('/preview', { what, ...more });
  }
  async function act(route: string, words: string, more: object): Promise<{ base?: string } | null> {
    if (!saved()) return null;
    wait(title.textContent!, words);
    return asked(route, more);
  }

  /** Another Home Assistant than last time, or not known to be the same (#817): a question of its own before the list, naming
   *  both. True to go on; Back and Close leave it unanswered, and then nothing follows. */
  function meant(v: HaPreview, name: string): true | Promise<true> {
    const { other } = v;
    if (!other) return true;
    return new Promise((yes) => {
      const no = back(), go = button(t('Yes, this one'), 'this-one', () => yes(true));
      no.classList.add('primary');
      step({ title: name, note: `${otherWords(other)} ${t('Is this the one you mean?')}`, tone: 'bad', body: [whichView(other)], acts: [no, go], focus: no });
    });
  }

  // ---- what differs -----------------------------------------------------------------------------------------------------
  async function differs(): Promise<void> {
    const v = await preview('differs');
    if (!v) return;
    const s = status!, parts: Child[] = [];
    if (s.state === 'both-changed' && v.base !== null) {
      parts.push(h('h3', {}, t('Changed on this computer')), changesView(listOf(v.base, v.here)), h('h3', {}, t('Changed in Home Assistant')), changesView(listOf(v.base, v.draft)));
    } else if (v.draft !== null && v.draft !== v.here) {
      const back = s.state === 'ha-newer';
      parts.push(h('h3', {}, back ? t('In the draft, and not on this computer yet') : t('On this computer, and not in the draft yet')), changesView(back ? listOf(v.here, v.draft) : listOf(v.draft, v.here)));
    }
    const other = v.files?.supported ? v.files.list.filter((f) => f.state !== 'same') : [];
    if (other.length) parts.push(h('h3', {}, t('Pictures, models and other files')), items(other.map(differsWords), 'differ'));
    parts.push(...tooOld(v.files));
    if (s.published.state !== 'none') {
      const newest = s.state === 'ha-newer' ? v.draft : v.here;
      parts.push(h('h3', {}, t('Not published yet')), v.published === null ? p(t('It cannot be listed: Home Assistant does not give out the house that is published, and it is not kept here.')) : v.published === newest ? p(t('Nothing: it is published.')) : changesView(listOf(v.published, newest)));
    }
    const b = back();
    step({ title: t('What differs'), body: parts, acts: [close(), b], focus: b });
  }

  // ---- send ---------------------------------------------------------------------------------------------------------------
  async function send(): Promise<void> {
    const v = await preview('send');
    if (!v || !await meant(v, t('Send to the draft in Home Assistant'))) return;
    const l = v.draft === null ? empty : listOf(v.draft, v.here), lost = v.replaces ? listOf(v.base ?? v.here, v.draft) : null;
    const go = button(v.replaces ? t('Replace the draft') : l?.changes.length ? tn(l.changes.length, 'Send {n} change', 'Send {n} changes') : t('Send'), 'do-send', async () => {
      const r = await act('/send', t('Sending…'), { shown: v.shown, ...sure(v), ...(v.replaces ? { replace: true } : {}) });
      if (r) void overview(t('Sent to the draft. Nothing was published.'));
    }, v.replaces ? 'danger' : 'primary');
    const no = back();
    step({ title: t('Send to the draft in Home Assistant'), note: v.replaces ? t('The draft there has changes that were not made here. Sending replaces them. The draft as it is now is kept in History on this computer first.') : '', tone: v.replaces ? 'bad' : '',
      body: [...(lost ? [h('h3', {}, t('Replaced in Home Assistant')), changesView(lost), h('h3', {}, t('Sent'))] : []),
        v.draft === null ? p(t('Home Assistant has no house yet. The whole house is sent.')) : changesView(l, v.draft === v.here ? t('The house itself is the same.') : t('No thing in the house differs, only how the file is written.')),
        ...filesView(v.along, v.stays, v.files),
        p(v.publishedAt ? t('This changes the draft only. The household keeps seeing the version from {when} until you publish.', { when: whenWords(v.publishedAt) }) : t('This changes the draft only. The household sees nothing of it until you publish.'), 'muted')],
      acts: [no, go], focus: v.replaces ? no : go });
  }

  // ---- fetch --------------------------------------------------------------------------------------------------------------
  /** The house file was written: the page takes it in as when anything else writes it, as one undo step. */
  async function taken(base: string | undefined, words: string, files: boolean): Promise<void> {
    dialog.close();                        // the page takes nothing in under a dialog
    for (let i = 0; i < 20 && base && await house!.holds() !== base; i++) { await o.look(); await new Promise((r) => setTimeout(r, 150)); }
    if (files && ed.source) {               // other pictures and models under the same names: read anew, not from what the page remembers
      const read = ed.source.readFile;
      ed.source.readFile = (path) => read(path);
      ed.builder.reset();
      ed.builder.newFiles();
      ed.rebuild(true);
      o.files();
    }
    openHaPart(ed, house, { ...o, done: words });
  }
  async function fetchIt(): Promise<void> {
    const v = await preview('fetch');
    if (!v || !await meant(v, t('Fetch from Home Assistant'))) return;
    const l = listOf(v.here, v.draft), locked = v.locked ?? [], lost = v.replaces ? listOf(v.base ?? v.draft!, v.here) : null, files = v.files?.supported ? v.files : undefined;
    const comes = files?.list.filter((f) => f.state === 'not-here' && !files.refused.includes(f.path)) ?? [], other = files?.list.filter((f) => f.state === 'differs' && !files.refused.includes(f.path)) ?? [], ticked = new Set<string>();
    const go = button(v.replaces ? t('Replace the house here') : l?.changes.length ? tn(l.changes.length, 'Fetch {n} change', 'Fetch {n} changes') : t('Fetch'), 'do-fetch', async () => {
      const r = await act('/fetch', t('Fetching…'), { shown: v.shown, ...sure(v), ...(v.replaces ? { replace: true } : {}), ...(locked.length ? { unlock: locked } : {}), ...(ticked.size ? { files: [...ticked] } : {}) });
      if (r) void taken(r.base, v.draft === v.here ? t('Fetched. What was replaced is in History.') : t('Fetched. The house as it was is in History, and Undo takes it back.'), comes.length + ticked.size > 0);
    }, v.replaces ? 'danger' : 'primary');
    const tick = h('input', { type: 'checkbox', 'data-ha-unlock': 'all' }) as HTMLInputElement;
    // a list where only files differ brings nothing before one is ticked
    const only = v.draft === v.here && !comes.length && v.along?.how !== 'fetched' && other.length > 0;
    const open = () => { go.disabled = (locked.length > 0 && !tick.checked) || (only && !ticked.size); };
    tick.onchange = open;
    open();
    const ticks = other.length > 0 && h('div', { class: 'ha-locked' }, p(t('These files are different here, and stay as they are. Tick those that the ones in Home Assistant should replace. The file here is kept in History first:')), ...other.map((f) => {
      const c = h('input', { type: 'checkbox', 'data-ha-file': f.path }) as HTMLInputElement;
      c.onchange = () => { if (c.checked) ticked.add(f.path); else ticked.delete(f.path); open(); };
      return h('label', {}, c, ' ', differsWords(f));
    }));
    const no = back();
    step({ title: t('Fetch from Home Assistant'), note: v.replaces ? t('The house here has changes that are not in Home Assistant. Fetching replaces them. The house as it is now is kept in History first.') : '', tone: v.replaces ? 'bad' : '',
      body: [...(lost ? [h('h3', {}, t('Replaced here')), changesView(lost), h('h3', {}, t('Fetched'))] : []),
        changesView(l, v.draft === v.here ? t('The house itself is the same.') : t('No thing in the house differs, only how the file is written.')),
        locked.length > 0 && h('div', { class: 'ha-locked' }, p(t('These measurements are confirmed here, and fetching changes them:')), h('ul', {}, ...[...measureWords(locked, v.here, [v.draft]).values()].map((x) => h('li', {}, x))), h('label', {}, tick, ' ', t('Yes, change these too'))),
        comes.length > 0 && h('h4', {}, t('Files that are fetched')), comes.length > 0 && items(comes.map((f) => withSize(f, 'there')), 'fetched'), ticks, ...leftView(files, 'fetch'), ...tooOld(v.files),
        v.along?.how === 'fetched' && p(t('{file}, with the neighbouring buildings, is fetched too.', { file: v.along.name })),
        p(t('The house here is kept in History first. Home Assistant is not changed.'), 'muted')],
      acts: [no, go], focus: v.replaces || locked.length ? no : go });
  }

  // ---- combine ------------------------------------------------------------------------------------------------------------
  async function combine(picked: Record<string, 'mine' | 'theirs'> = {}, unlock: string[] = [], seen: string[] = []): Promise<void> {
    const side = (x: string) => Object.keys(picked).filter((k) => picked[k] === x), choice = { mine: side('mine'), theirs: side('theirs'), unlock };
    const v = await preview('combine', choice);
    if (!v) return;
    const no = back();
    if (v.questions) {
      const [mine, theirs] = [listOf(v.base, v.here) ?? empty, listOf(v.base, v.draft) ?? empty], now: Record<string, 'mine' | 'theirs'> = { ...picked };
      const go = button(t('Continue'), 'choose', () => void combine(now, unlock, seen), 'primary') as HTMLButtonElement;
      const open = () => { go.disabled = v.questions!.some((k) => !now[k]); };
      const did = (l: ChangeList, key: string) => changesAt(l, key).map(changeLine).join('; ') || t('Changed');
      const fileOf = (key: string) => v.files?.list.find((f) => fileKey(f.path) === key);
      const asks = v.questions.map((key, i) => h('fieldset', { 'data-question': key }, h('legend', {}, fileOf(key)?.path || (changesAt(mine, key)[0] ?? changesAt(theirs, key)[0])?.where || t('The house')), ...(['mine', 'theirs'] as const).map((s) => {
        const r = h('input', { type: 'radio', name: `ha-q-${i}`, value: s }) as HTMLInputElement;
        r.onchange = () => { now[key] = s; open(); };
        return h('label', {}, r, h('span', {}, h('strong', {}, s === 'mine' ? t('This computer') : 'Home Assistant'), ` ${fileOf(key) ? t('its file, {size}', { size: sizeText(fileOf(key)![s === 'mine' ? 'here' : 'there']) }) : did(s === 'mine' ? mine : theirs, key)}`));
      })));
      open();
      return step({ title: t('Combine both'), note: tn(v.questions.length, '{n} thing was changed in both places. Choose which to keep.', '{n} things were changed in both places. Choose which to keep.'), tone: 'act', body: asks, acts: [no, go], focus: asks[0]!.querySelector('input')! });
    }
    // confirmed measurements: those that stay, those the person has said may change, and those that hold it all up
    const ids = [...new Set([...seen, ...(v.kept ?? []), ...(v.locked ?? []), ...unlock])], words = measureWords(ids, v.here, [v.draft, v.result ?? null]);
    const box = ids.length > 0 && h('div', { class: 'ha-locked' }, p(v.locked ? t('These measurements are confirmed, and the two houses do not agree on them. Tick those that may change:') : t('These measurements are confirmed here, so they stay as they are. Tick one to take what Home Assistant has:')), ...ids.map((id) => {
      const c = h('input', { type: 'checkbox', 'data-ha-unlock': id }) as HTMLInputElement;
      c.checked = unlock.includes(id);
      c.onchange = () => void combine(picked, c.checked ? [...unlock, id] : unlock.filter((x) => x !== id), ids);
      return h('label', {}, c, ' ', words.get(id)!);
    }));
    if (v.locked) return step({ title: t('Combine both'), note: t('Nothing has been changed yet.'), body: [box], acts: [no] });
    const files = v.files?.supported ? v.files : undefined, theirs = (f: HouseFile) => !files!.refused.includes(f.path) && (f.state === 'not-here' || (f.state === 'differs' && (f.side === 'there' || v.settled?.some((x) => x.key === fileKey(f.path) && x.took === 'theirs'))));
    const into = files?.list.filter(theirs) ?? [], out = files?.list.filter((f) => (f.state === 'not-there' || f.state === 'differs') && !theirs(f) && !files.refused.includes(f.path)) ?? [];
    const go = button(t('Combine'), 'do-combine', async () => {
      const r = await act('/combine', t('Combining…'), { shown: v.shown, ...choice });
      if (r) void taken(r.base, t('Combined in the house here, and not sent yet. The house as it was is in History, and Undo takes it back.'), into.length > 0);
    }, 'primary');
    step({ title: t('Combine both'), body: [h('h3', {}, t('Comes into the house here')), changesView(listOf(v.here, v.result!)), into.length > 0 && items(into.map((f) => (f.state === 'differs' ? t('{file} ({size}): replaces the one here, which is kept in History', { file: f.path, size: sizeText(f.there) }) : withSize(f, 'there'))), 'fetched'), box,
      h('h3', {}, t('To send to Home Assistant afterwards')), changesView(listOf(v.draft, v.result!)), out.length > 0 && items(out.map((f) => withSize(f, 'here')), 'sent'), ...(files ? leftView({ ...files, list: [] }, 'fetch') : []), ...tooOld(v.files),
      p(t('The house here is kept in History first. The draft and what the household sees are not changed.'), 'muted')], acts: [no, go], focus: go });
  }

  // ---- publish ------------------------------------------------------------------------------------------------------------
  async function publish(): Promise<void> {
    const s = status!;
    if (!s.draft?.sameAsComputer) {
      const first = beforePublish(s), no = back();
      const go = button(LABEL[first](), first, () => void ({ send, fetch: fetchIt, combine: () => combine(), publish, differs } as Record<Act, () => Promise<void>>)[first](), 'primary');
      return step({ title: t('Publish'), note: t('What is published is the house here, and the draft in Home Assistant is another. Bring the two in step first. Then publish.'), tone: 'act', acts: [no, go], focus: go });
    }
    const v = await preview('publish', {}, t('Building the house to see what the household would get…'));
    if (!v?.plan) return;
    const plan = v.plan, no = back();
    if (plan.nothing) return step({ title: t('Publish'), note: t('The dashboards show this house already.'), acts: [close(), no], focus: no });
    if (!await meant(v, t('Publish'))) return;
    const names = (title: string, l: string[]) => (l.length ? [h('h4', {}, title), h('ul', {}, ...l.slice(0, 12).map((x) => h('li', {}, x)), ...(l.length > 12 ? [h('li', {}, t('and {n} more', { n: l.length - 12 }))] : []))] : []);
    const gone = plan.removes === null ? p(t('It cannot be said which older version Home Assistant removes.')) : plan.removes.length
      ? h('ul', { 'data-removes': '' }, ...plan.removes.map((r) => h('li', {}, t('The version from {when} is removed and cannot be brought back.', { when: whenWords(r.at) || r.version })))) : p(t('No older version is removed.'));
    const go = button(t('Publish'), 'do-publish', async () => {
      const r = await act('/publish', t('Publishing…'), { shown: v.shown, ...sure(v), plan: plan.hash });
      if (r) void overview(t('Published. Open dashboards show this house within seconds.'));
    });
    go.disabled = plan.blocked;
    no.classList.add('primary');              // never the main choice
    step({ title: t('Publish: what the household sees'), note: plan.blocked ? refusedWords('blocked') : t('This changes the house on every dashboard in Home Assistant.'), tone: plan.blocked ? 'bad' : 'act',
      body: [h('h3', {}, t('Changes for the household')), plan.first ? p(t('Nothing is published yet, so the whole house is new.')) : v.published === null ? p(t('It cannot be listed: Home Assistant does not give out the house that is published, and it is not kept here.')) : changesView(listOf(v.published, v.here), t('No thing in the house differs, but its files do.')),
        ...names(t('Entities that Home Assistant does not have'), plan.missing), ...names(t('Entities that are unavailable right now'), plan.unavailable),
        ...names(t('Files that were not found and are left out'), plan.lacking),
        ...(v.files?.supported ? names(t('Files kept with the version, for administrators only'), v.files.list.filter((f) => f.state === 'same').map((f) => withSize(f, 'here'))) : []), ...leftView(v.files, 'publish'), ...tooOld(v.files),
        h('h4', {}, t('Older versions')), gone, ...staysView(v.stays)],
      acts: [no, go], focus: no });
  }

  document.body.append(dialog);
  dialog.showModal();
  void overview(o.done);
}
