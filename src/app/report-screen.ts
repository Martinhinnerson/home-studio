// Reads the page for a problem report (#873). The report's picture is the drawing alone (a page cannot photograph its
// own panels), so the words on screen go with it. Never read: fields' contents, the chat, the task and wish drawers,
// and anything in a dialog that asks for a password beyond its heading.
import { lang } from './i18n.ts';
import type { Screen } from './report-screen-logic.ts';

const PRIVATE = '#tasks-drawer, #wishes-drawer, #chat, #home-line, input, textarea, select, [contenteditable], .note-private';
const MESSAGES = '#toast, #hint.error, #hint.warning, #status .warn, #status .error, #site-note, #try-banner, .recent-notice, [role=alert], [role=status], .err, .elec-warn, .warn, .fits-warn, .measure-warn, .storage-problem';

const seen = (e: Element) => (e as HTMLElement).checkVisibility?.({ checkVisibilityCSS: true }) !== false && e.getClientRects().length > 0;
/** An element's words, without anything private inside it. */
function words(e: Element): string {
  if (e.closest(PRIVATE)) return '';
  const copy = e.cloneNode(true) as Element;
  for (const x of copy.querySelectorAll(`${PRIVATE}, button, [hidden]`)) x.remove();
  const parts: string[] = [], walk = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent?.trim()) parts.push(n.textContent.trim());
  return parts.join(' ');
}
const label = (e: Element): string => (e.getAttribute('aria-label') || e.getAttribute('title') || (e.matches(PRIVATE) ? '' : words(e) || e.textContent) || '').trim();

let clicked: Element | null = null, clickedAs = '', toast: { text: string; at: number } | null = null, watching = false;

/** From now on remember the last thing pressed outside the report's own form, and the last short message. */
export function watchScreen(): void {
  if (watching) return;
  watching = true;
  addEventListener('pointerdown', (ev) => {
    const hit = ev.target as Element | null;      // a button before the icon inside it
    const at = hit?.closest?.('button, [role=menuitem], [role=tab], summary, label, a, input, select, textarea') ?? hit?.closest?.('canvas, #plan-paper');
    if (!at || at.closest('#tasks-drawer, #tasks-button')) return;
    clicked = at;
    // worked out now: the panel may be drawn again before the report is written
    const box = at.closest('dialog, [role=menu], #panel, #tools, #toolbar, #context-bar, #viewport');
    const where = box ? box.matches('dialog') ? box.querySelector('h2, h3')?.textContent?.trim() ?? 'dialog' : box.id || 'menu' : '';
    const what = at.matches('canvas, #plan-paper') ? ''      // the drawing: its words are the house's
      : at.matches('input, select, textarea') ? (at.closest('label') ? words(at.closest('label')!) : at.getAttribute('aria-label') ?? '') : label(at);
    clickedAs = [at.id === 'plan-paper' ? 'drawing' : at.tagName.toLowerCase(), what.slice(0, 60) && `"${what.slice(0, 60)}"`, where && `(${where})`].filter(Boolean).join(' ');
  }, true);
  const el = document.getElementById('toast');
  if (el) new MutationObserver(() => { if (!el.classList.contains('hidden')) toast = { text: words(el), at: Date.now() }; })
    .observe(el, { childList: true, attributes: true, attributeFilter: ['class'] });
}

export function readScreen(): Screen {
  const tab = document.querySelector('#panel-tabs [aria-selected=true]');
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  const menu = [...document.querySelectorAll('.menu, [role=menu]')].find((m) => !(m as HTMLElement).hidden && seen(m));
  const secret = (e: Element) => !!e.closest('dialog')?.querySelector('input[type=password]');
  const messages = [...document.querySelectorAll(MESSAGES)].filter((e) => seen(e) && !secret(e) && !e.parentElement?.closest(MESSAGES)).map(words).filter(Boolean);
  const age = toast ? Math.round((Date.now() - toast.at) / 1000) : Infinity;
  return {
    size: [innerWidth, innerHeight], language: lang,
    tab: tab ? label(tab) : undefined,
    tool: document.getElementById('context-bar')?.dataset.tool,
    dialog: dialog?.querySelector('h2, h3')?.textContent ?? undefined,
    menu: menu ? menu.getAttribute('aria-label') || menu.id : undefined,
    clicked: clicked ? clickedAs : undefined,
    messages,
    gone: toast && age <= 60 && !messages.includes(toast.text) ? { text: toast.text, seconds: age } : undefined,
  };
}

/** The names that stand for this house, which the report must not repeat. */
export function houseNames(): string[] {
  const ed = (window as any).studio?.ed;
  return [ed?.raw?.house, ed?.source?.label, ed?.source?.name].filter((n): n is string => typeof n === 'string');
}
