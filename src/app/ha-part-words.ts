// The words of the Home Assistant part (#812): the mark by the house's name, where the three copies stand, which buttons
// make sense and what a refusal means. No DOM: test/ha-part-words.test.ts. The states are core/ha-status.ts's.
import type { HaPartStatus } from './house-ha-api.ts';
import { lang, t, tn } from './i18n.ts';

export type Tone = 'ok' | 'act' | 'off';
/** The mark: "Home Assistant: older". Null: nothing to say, because no Home Assistant is set up. */
export function markWords(s: HaPartStatus): { text: string; tone: Tone } | null {
  if (s.unreachable === 'not-set-up') return null;
  switch (s.state) {
    case 'in-step': return { text: t('in step'), tone: 'ok' };
    case 'draft-newer': return { text: t('not published yet'), tone: 'act' };
    case 'published-differs': return { text: t('another version published'), tone: 'act' };
    case 'computer-newer': return { text: t('older'), tone: 'act' };
    case 'ha-newer': return { text: t('newer'), tone: 'act' };
    case 'both-changed': return { text: t('both changed'), tone: 'act' };
    case 'never-sent': case 'other-instance': return { text: t('not sent yet'), tone: 'act' };
    case 'not-reachable': return { text: t('not reachable'), tone: 'off' };
  }
}

/** Why Home Assistant gave no answer, and what to do. */
export function whyWords(why: string | undefined): string {
  switch (why) {
    case 'not-set-up': return t('No Home Assistant is set up. Give its address and an access token in the connection settings.');
    case 'token-refused': return t('Home Assistant did not accept the access token. Make a new one there and give it in the connection settings.');
    case 'no-integration': return t('This Home Assistant does not have the Home Studio integration, or has one that is too old.');
    case 'connect': case 'timeout': return t('Home Assistant does not answer. Check that it is on and on the same network as this computer. You can keep working, and look again later.');
    default: return t('Home Assistant did not give an answer that can be used. Look again in a moment.');
  }
}

/** Where they stand, in one or two sentences. */
export function verdict(s: HaPartStatus): string {
  const n = s.counts?.between ?? 0;
  switch (s.state) {
    case 'in-step': return s.published.state === 'same' ? t('In step: this computer, the draft and what is published are the same house.') : t('This computer and the draft are the same house. Home Assistant did not say what is published.');
    case 'draft-newer': return s.published.state === 'none' ? t('The draft is in Home Assistant, but nothing is published yet.') : t('The draft is newer than what the household sees.');
    case 'published-differs': return t('Something else is published than what this computer and the draft hold.');
    case 'computer-newer': return s.draft?.source === 'none' ? t('This computer is newer: Home Assistant no longer has the house.') : n ? tn(n, 'This computer is newer. Home Assistant lacks {n} change.', 'This computer is newer. Home Assistant lacks {n} changes.') : t('This computer is newer.');
    case 'ha-newer': return n ? tn(n, 'Home Assistant is newer. This computer lacks {n} change.', 'Home Assistant is newer. This computer lacks {n} changes.') : t('Home Assistant is newer.');
    case 'both-changed': return s.canCombine ? t('Both changed since they were last the same.') : t('Both changed since they were last the same, and they cannot be combined: the house they both started from is not kept. Choose one of them.');
    case 'never-sent': return s.draft?.source === 'draft' ? t('This house was never sent to this Home Assistant, which has a draft of its own. See what differs, then choose one of them.') : t('This house was never sent to this Home Assistant.');
    case 'other-instance': return t('This house was last in step with another Home Assistant. Check the address above before you send.');
    case 'not-reachable': return whyWords(s.unreachable);
  }
}

export type Act = 'send' | 'fetch' | 'combine' | 'publish' | 'differs';
/** The buttons of a state, in the order they stand, and the main one. Publishing is never the main one. */
export function actsOf(s: HaPartStatus): { acts: Act[]; main: Act | null } {
  if (s.state === 'not-reachable' || !s.draft) return { acts: [], main: null };
  if (s.draft.sameAsComputer) return { acts: s.published.state === 'same' ? [] : ['differs', 'publish'], main: null };
  if (s.draft.source === 'none') return { acts: ['publish', 'send'], main: 'send' };
  if (s.state === 'computer-newer') return { acts: ['differs', 'publish', 'send'], main: 'send' };
  if (s.state === 'ha-newer') return { acts: ['differs', 'publish', 'fetch'], main: 'fetch' };
  if (s.state === 'both-changed' && s.canCombine) return { acts: ['differs', 'publish', 'fetch', 'send', 'combine'], main: 'combine' };
  // no start in common: the person chooses a side; a house that is only published there is not lost
  return { acts: ['differs', 'publish', 'fetch', 'send'], main: s.state === 'never-sent' && s.draft.source === 'published' ? 'send' : null };
}
/** What Publish asks for first, when the draft is not the house here. */
export const beforePublish = (s: HaPartStatus): Act => { const { main } = actsOf(s); return main ?? 'send'; };

export interface Row { title: string; what: string; when: string; badge: string; strong: boolean }
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** "today 14:32", "yesterday 18:05", "21 Dec 18:05"; empty when it is not known. */
export function whenWords(at: string | null, now = new Date()): string {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const tag = lang === 'sv' ? 'sv' : 'en-GB', time = d.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' }), days = Math.round((day(now) - day(d)) / 86400000);
  if (days === 0) return t('today {time}', { time });
  if (days === 1) return t('yesterday {time}', { time });
  return `${d.toLocaleDateString(tag, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })} ${time}`;
}
const at = (words: (when: string) => string, time: string | null, now?: Date) => { const when = whenWords(time, now); return when ? words(when) : ''; };

/** The three rows. */
export function rows(s: HaPartStatus, now?: Date): Row[] {
  const c = s.counts, d = s.draft, p = s.published, behind = (n: number | null | undefined) => (n ? tn(n, '{n} change behind', '{n} changes behind') : t('Older'));
  const both = s.state === 'both-changed', alone = s.newest.length === 1 ? s.newest[0] : null, newest = t('Newest'), step = t('In step');
  const computer: Row = { title: t('This computer'), what: t('{file} in {folder}', { file: 'house.yaml', folder: s.folder }), when: at((when) => t('Saved {when}', { when }), s.computer.at, now), strong: alone === 'computer',
    badge: both ? (c?.here ? tn(c.here, '{n} change here', '{n} changes here') : t('Changed')) : s.state === 'ha-newer' ? behind(c?.between) : s.state === 'in-step' ? step : s.newest.includes('computer') ? newest : '' };
  if (!d) return [computer];
  const draft: Row = { title: t('Draft in Home Assistant'), what: d.source === 'none' ? t('Nothing there yet') : d.source === 'published' ? t('None saved: the editor there opens the published house') : t('What the editor inside Home Assistant opens'),
    when: d.source === 'draft' ? at((when) => t('Saved {when}', { when }), d.at, now) : '', strong: s.state === 'ha-newer',
    badge: d.source === 'none' ? '' : both ? (c?.draft ? tn(c.draft, '{n} change there', '{n} changes there') : t('Changed')) : s.state === 'computer-newer' ? behind(c?.between) : s.state === 'ha-newer' ? newest : s.state === 'in-step' ? step
      : d.sameAsComputer ? newest : t('Another house') };
  const published: Row = { title: t('Published'), what: t('What the household sees on the dashboards'), when: p.state === 'none' ? t('Nothing yet') : at((when) => t('Published {when}', { when }), p.at, now), strong: false,
    badge: p.state === 'none' || p.state === 'unknown' ? '' : p.state === 'same' ? (s.state === 'computer-newer' ? behind(c?.published ?? c?.between) : s.state === 'in-step' ? step : t('As the draft')) : p.sameAsComputer ? t('As this computer') : c?.published ? tn(c.published, '{n} change apart', '{n} changes apart') : p.state === 'older' ? t('Older') : t('Another version') };
  return [computer, draft, published];
}

/** What a refusal means for the person, and that nothing was done. */
export function refusedWords(code: string, why?: string): string {
  switch (code) {
    case 'ha': return whyWords(why);
    case 'server': case 'failed': return t('The local server does not answer. Start it again with the house’s folder, and look again.');
    case 'token': case 'readonly': case 'gone': case 'moved': return t('The local server no longer has this house. Start it with the house’s folder again.');
    case 'changed': case 'replace': case 'locked': case 'nothing': return t('Something changed since this was shown, so nothing was done. Look again.');
    case 'file': return t('The house file was changed by something else, so nothing was done. The editor takes that change in first. Look again in a moment.');
    case 'draft-differs': return t('The draft in Home Assistant is not the house here. Send or fetch first, then publish.');
    case 'history': return t('Nothing was done: the earlier version could not be kept in History first. Look at the folder’s free space and permissions.');
    case 'link': return t('Nothing was done: a folder beside the house is a link, and the local server does not write through links.');
    case 'denied': return t('Nothing was done: this computer does not allow writing in the house’s folder.');
    case 'empty': return t('There is no house in Home Assistant to fetch.');
    case 'unread': return t('Nothing was done: one of the two houses cannot be read.');
    case 'context': return t('Nothing was done: the house in Home Assistant names a file for its neighbours that would replace another file here.');
    case 'no-base': return t('They cannot be combined: the house they both started from is not kept. Choose one of them.');
    case 'build': return t('The house could not be built, so there is nothing to publish. Look at Worth a look in the House tab.');
    case 'different': return t('Home Assistant refused it: a very different house is published there. If it should be replaced, publish from the Home Studio panel in Home Assistant, which asks about it.');
    case 'blocked': return t('This house needs a newer Home Studio integration in Home Assistant. Update it there first.');
    case 'publish': return t('Home Assistant answered, but what it shows now is not what was sent. Look at the dashboards, and at Published versions in the Home Studio panel there.');
    default: return t('It could not be done. Look again in a moment.');
  }
}
