// Home Assistant's mark by the house's name, and the way into its dialog (#812): "Home Assistant: older". Only for a house
// that the local server writes (server-house.ts), and only when a Home Assistant is set up there. It asks when the house is
// opened, after Save, when the dialog opens and when the window is returned to, then at most once a minute; it never waits
// for an answer, and says nothing more than its two words when there is none. The dialog: ha-part-dialog.ts, loaded when opened.
import type { Editor } from './editor.ts';
import type { HaPartStatus } from './house-ha-api.ts';
import { markWords, verdict } from './ha-part-words.ts';
import { inHomeAssistant } from './hosted.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { serverHandle, type ServerHandle } from './server-house.ts';

const EVERY = 60_000, NAME = 'Home Assistant';

export interface HaPartOptions {
  /** the mark stands before this in the top bar, and in `stage`'s corner on a phone */
  before: HTMLElement; stage: HTMLElement;
  /** the File menu's entry; Search presses it too */
  menu: HTMLElement;
  /** the person's save, with its own questions */
  save: () => Promise<void>;
  /** a field being typed in is taken first; false when it holds a mistake */
  commit: () => boolean;
  /** look at the house file now, as when something else wrote it */
  look: () => Promise<void>;
  /** pictures or models came: say again what the house names and cannot read */
  files: () => void;
  settings: () => Promise<unknown>;
}

export function mountHaPart(ed: Editor, o: HaPartOptions): void {
  if (inHomeAssistant()) { o.menu.remove(); return; }       // the panel there has its own Save and Publish
  const text = h('span', {}), mark = h('button', { type: 'button', id: 'ha-mark', class: 'ha-mark', hidden: '' }, h('span', { class: 'ha-dot', 'aria-hidden': 'true' }), text) as HTMLButtonElement;
  const narrow = matchMedia('(max-width: 820px), (max-height: 500px)');
  const put = () => { if (narrow.matches) o.stage.append(mark); else o.before.before(mark); };
  put();
  narrow.addEventListener('change', put);

  let house: ServerHandle | null = null, asked = 0, turn = 0, dirty = false;
  const show = (s: HaPartStatus | null) => {
    const words = s && markWords(s);
    mark.hidden = !words;
    if (!words) return;
    mark.dataset.tone = words.tone;
    mark.dataset.state = s.state;
    text.replaceChildren(h('span', { class: 'ha-long' }, NAME), h('span', { class: 'ha-short' }, 'HA'), `: ${words.text}`);
    mark.title = verdict(s);
    mark.setAttribute('aria-label', `Home Assistant: ${words.text}`);
  };
  async function ask(now: boolean): Promise<void> {
    const mine = house;
    if (!mine || (!now && (document.visibilityState === 'hidden' || Date.now() - asked < EVERY))) return;
    const n = ++turn;
    asked = Date.now();
    const s = await mine.ha('/status').catch(() => null) as HaPartStatus | null;
    if (n === turn && house === mine && s) show(s);          // without the server the last word stays: Save says that it is gone
  }
  ed.on((what) => {
    if (what !== 'status' && what !== 'doc') return;
    const now = ed.doc ? serverHandle(ed.source) : null, saved = dirty && !ed.dirty;
    dirty = ed.dirty;
    if (now !== house) { house = now; turn++; asked = 0; show(null); void ask(true); } else if (saved) void ask(true);
  });
  addEventListener('focus', () => void ask(false));
  document.addEventListener('visibilitychange', () => void ask(false));

  const open = async (from: HTMLElement) => {
    if (!o.commit()) return;
    const m = await import('./ha-part-dialog.ts').catch(() => null);
    if (!m) return ed.toast(t('This part could not be loaded. Reload the page.'));
    m.openHaPart(ed, house, { ...o, told: (s) => { turn++; asked = Date.now(); show(s); }, from });
  };
  mark.onclick = () => void open(mark);
  o.menu.onclick = () => { const back = document.getElementById('file-button')!; back.focus(); void open(back); };
}
