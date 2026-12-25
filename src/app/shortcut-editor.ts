// Recording a new key in the shortcut sheet (#349). A shortcut's keys are a button; pressing it opens a line
// under the row that takes the next combination. Escape cancels. Tab and Shift+Tab are never recorded: they
// go on to Clear, Reset and Cancel, where Enter presses as usual, and leaving the line ends the recording.
// While it listens no other key listener hears anything, so this module's own is in place before theirs.
import { comboFrom, joinKeys, MODIFIER_KEYS, parts, writeKeysFor, type Combo } from './keymap.ts';
import { t } from './i18n.ts';

/** What the recorder asks of the table (shortcuts.ts). */
export interface KeyStore {
  name(id: string): string;
  /** the keys as the sheet writes them, '' for none */
  show(id: string): string;
  caps(show: string): HTMLElement;
  changed(id: string): boolean;
  mac(): boolean;
  refusal(id: string, c: Combo): string | null;
  /** where the key means something else and wins, or null */
  note(c: Combo): string | null;
  owners(id: string, c: Combo): string[];
  takers(id: string): string[];
  set(id: string, c: Combo | null): void;
  reset(id: string): void;
}

interface Recording {
  store: KeyStore; id: string; live: HTMLElement; redraw: () => void;
  item: HTMLElement; box: HTMLElement; field: HTMLButtonElement; message: HTMLElement;
  /** waiting for Move or Cancel: keys are the buttons' own again */
  asking: boolean;
}
let now: Recording | null = null;

export function stopRecording(): void {
  now?.box.remove();
  now?.item.classList.remove('recording');
  now = null;
}

const plain = (show: string): string => show.replace(/\[([^\]]+)\]/g, '$1');
const button = (label: string, run: () => void): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.onclick = run;
  return b;
};

/** A changeable shortcut's row in the sheet. */
export function keyButton(store: KeyStore, id: string, extra: string, live: HTMLElement, redraw: () => void): HTMLElement {
  const item = document.createElement('div');
  item.className = 'key-item';
  const row = document.createElement('div');
  row.className = 'k';
  const name = store.name(id), show = store.show(id);
  const label = document.createElement('span');
  label.textContent = name;
  const side = document.createElement('span');
  side.className = 'keys';
  const key = button('', () => {
    if (now?.item === item) return finish(t('Nothing changed.'));
    start(store, id, item, live, redraw);
  });
  key.className = 'key-btn' + (store.changed(id) ? ' own' : '');
  key.dataset.keyFor = id;
  if (show) key.append(store.caps(show)); else key.textContent = t('No key');
  const said = show ? t('Change the key for {name}, now {keys}', { name, keys: plain(show) }) : t('Change the key for {name}, it has none', { name });
  key.setAttribute('aria-label', said);
  key.title = said;
  side.append(key);
  if (extra) side.append(store.caps(' · ' + extra));
  row.append(label, side);
  item.append(row);
  return item;
}

function start(store: KeyStore, id: string, item: HTMLElement, live: HTMLElement, redraw: () => void): void {
  stopRecording();
  const box = document.createElement('div');
  box.className = 'rec';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', t('New key for {name}', { name: store.name(id) }));
  const field = button(t('Press the new keys…'), () => field.focus());
  field.className = 'rec-field';
  const message = document.createElement('p');
  message.className = 'rec-msg';
  const clear = button(t('Clear|key'), () => { store.set(id, null); finish(t('{name} has no key now.', { name: store.name(id) })); });
  clear.className = 'rec-clear';
  const back = button(t('Reset'), () => {
    const others = store.takers(id);
    if (others.length) return ask(t('The usual key of {name} is used by {other}.', { name: store.name(id), other: names(others) }), () => { store.reset(id); done(); });
    store.reset(id);
    done();
  });
  back.className = 'rec-reset';
  back.disabled = !store.changed(id);
  const cancel = button(t('Cancel'), () => finish(t('Nothing changed.')));
  box.append(field, clear, back, cancel, message);
  item.append(box);
  item.classList.add('recording');
  now = { store, id, live, redraw, item, box, field, message, asking: false };
  field.focus();
  box.scrollIntoView({ block: 'nearest' });
  live.textContent = t('Recording a new key for {name}. Press the keys. Escape cancels, Tab moves on.', { name: store.name(id) });
}

const names = (ids: string[]): string => ids.map((x) => now!.store.name(x)).join(', ');

function say(text: string): void {
  if (!now) return;
  now.message.textContent = text;
  now.live.textContent = text;
}

/** Another has it: move it here, or leave things as they are. */
function ask(text: string, move: () => void): void {
  if (!now) return;
  now.asking = true;
  const yes = button(t('Move it here'), move), no = button(t('Cancel'), () => finish(t('Nothing changed.')));
  yes.className = 'rec-move';
  now.box.replaceChildren(now.message, yes, no);
  say(text);
  yes.focus();
}

/** Close the line, draw the rows again and give the focus back to the shortcut's button. */
function finish(text: string, note = ''): void {
  if (!now) return;
  const { id, live, redraw, box } = now, sheet = box.closest('.sheet');
  stopRecording();
  redraw();
  const key = sheet?.querySelector<HTMLElement>(`[data-key-for="${id}"]`);
  key?.focus();
  if (note) {                                             // stays under the row until the sheet is drawn again
    const p = document.createElement('p');
    p.className = 'rec-msg';
    p.textContent = note;
    key?.closest('.key-item')?.append(p);
  }
  live.textContent = note ? `${text}. ${note}` : text;
}

function done(claimed: string | null = null): void {
  if (!now) return;
  const name = now.store.name(now.id), keys = plain(now.store.show(now.id));
  finish(keys ? t('{name}: {keys}', { name, keys }) : t('{name} has no key now.', { name }), claimed ? t(claimed) : '');
}

const swallow = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };

function down(e: KeyboardEvent): void {
  const r = now;
  if (!r) return;
  if (e.key === 'Escape') { swallow(e); return finish(t('Nothing changed.')); }
  if (e.key === 'Tab') {                                  // focus moves first; then see where it went
    setTimeout(() => { if (now === r && !r.item.contains(document.activeElement)) stopRecording(); });
    return;
  }
  if (r.asking) return;
  const own = e.target !== r.field && r.box.contains(e.target as Node);
  if (own && (e.key === 'Enter' || e.key === ' ')) return;
  swallow(e);
  if (e.repeat || e.isComposing) return;
  const mac = r.store.mac(), combo = comboFrom(e);
  if (!combo) { r.field.textContent = held(e, mac); return; }
  const pressed = joinKeys(parts(combo, mac), mac);
  r.field.textContent = pressed;
  const why = r.store.refusal(r.id, combo);
  if (why) return say(`${pressed}: ${t(why, { back: writeKeysFor('Shift+R', mac) })}`);
  const others = r.store.owners(r.id, combo);
  const take = () => { r.store.set(r.id, combo); done(r.store.note(combo)); };
  if (others.length) return ask(t('{keys} is used by {other}.', { keys: pressed, other: names(others) }), take);
  take();
}

/** The modifiers down so far. */
function held(e: KeyboardEvent, mac: boolean): string {
  const caps = [...(e.ctrlKey || e.metaKey ? [mac ? '⌘' : 'Ctrl'] : []), ...(e.altKey ? [mac ? '⌥' : 'Alt'] : []), ...(e.shiftKey ? [mac ? '⇧' : 'Shift'] : [])];
  return caps.length ? `${joinKeys(caps, mac)} …` : t('Press the new keys…');
}

function up(e: KeyboardEvent): void {
  if (!now || now.asking || e.key === 'Tab') return;
  e.preventDefault();                                     // Space would press a button, Alt open a menu
  if (MODIFIER_KEYS.has(e.key) && /…$/.test(now.field.textContent ?? '')) now.field.textContent = held(e, now.store.mac());
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', down, true);
  window.addEventListener('keyup', up, true);
  // a click elsewhere ends it (on the click, so that nothing moves under the pointer before)
  document.addEventListener('click', (e) => { if (now && !now.item.contains(e.target as Node) && (e.target as Node).isConnected) stopRecording(); }, true);
}
