// The words of the Home Assistant part (#812): the mark by the house's name, where the three copies stand, which buttons
// make sense and what a refusal means. No DOM: test/ha-part-words.test.ts. The states are core/ha-status.ts's.
import type { HaNamed, HaOther, HaPartStatus, HaWaits } from './house-ha-api.ts';
import { versionText } from '../core/ha-status.ts';
import { sizeWords, type HouseFile } from '../core/ha-files.ts';
import { lang, t, tn } from './i18n.ts';

export type Tone = 'ok' | 'act' | 'off';
/** The mark: "Home Assistant: older". Null: nothing to say, because no Home Assistant is set up. */
export function markWords(s: HaPartStatus): { text: string; tone: Tone } | null {
  if (s.unreachable === 'not-set-up') return null;
  switch (s.state) {
    case 'in-step': return { text: t('in step'), tone: 'ok' };
    case 'draft-newer': return { text: t('not published yet'), tone: 'act' };
    case 'published-differs': return { text: t('another version published'), tone: 'act' };
    case 'computer-newer': return { text: s.waits ? t('needs a look') : t('older'), tone: 'act' };
    case 'ha-newer': return { text: t('newer'), tone: 'act' };
    case 'both-changed': return { text: t('both changed'), tone: 'act' };
    case 'never-sent': return { text: t('not sent yet'), tone: 'act' };
    case 'other-instance': return { text: s.other?.match === 'unknown' ? t('new address') : t('another than before'), tone: 'act' };
    case 'not-reachable': return { text: t('not reachable'), tone: 'off' };
  }
}

/** Why Home Assistant gave no answer, and what to do. */
export function whyWords(why: string | undefined): string {
  switch (why) {
    case 'not-set-up': return t('No Home Assistant is set up. Give its address and an access token in the connection settings.');
    case 'token-refused': return t('Home Assistant did not accept the access token. Make a new one there and give it in the connection settings.');
    case 'no-integration': return t('This Home Assistant does not have the Home Studio integration, or has one that is too old.');
    case 'not-admin': return t('The access token does not belong to an administrator of Home Assistant, who alone may keep files there. Make one as an administrator and give it in the connection settings.');
    case 'no-room': return t('Home Assistant has no room left for the files. Make room there, and send again.');
    case 'no-file': return t('Home Assistant no longer has one of the files. Nothing was changed. Look again.');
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
    case 'other-instance': return s.other ? otherWords(s.other) : t('This house was last in step with another Home Assistant.');
    case 'not-reachable': return whyWords(s.unreachable);
  }
}

/** Why a newer house here waits for the person, although it is sent after each Save (#816). */
export function waitsWords(why: HaWaits): string {
  switch (why) {
    case 'first': return t('Send it yourself the first time. After that it goes by itself after each Save.');
    case 'confirmed': return t('A confirmed measurement is another in Home Assistant, so it is not sent by itself. Look at the list and send it yourself.');
    case 'files': return t('A file in Home Assistant would be replaced, so it is not sent by itself. Look at the list and send it yourself.');
    case 'unread': return t('The house has a mistake in it, so it is not sent by itself.');
    default: return t('Home Assistant is not as it was after the last send, so it is not sent by itself. Look at the list and send it yourself.');
  }
}
/** What sending after each Save does as things stand, under its tick box. */
export function afterSaveWords(s: HaPartStatus): string {
  if (s.waits) return waitsWords(s.waits);
  switch (s.state) {
    case 'in-step': case 'draft-newer': case 'published-differs': case 'computer-newer': return t('It is sent about half a minute after the last Save.');
    case 'never-sent': return waitsWords('first');
    case 'not-reachable': return t('It is tried again after the next Save.');
    default: return t('Nothing is sent by itself before you have settled this.');
  }
}

/** Another Home Assistant than last time, or an address that does not tell (#817). */
export function otherWords(o: HaOther): string {
  if (o.match === 'unknown') return t('Home Assistant has another address than when this house was last in step, and it cannot be told if it is the same one.');
  if (o.was.host === o.now.host) return t('Another Home Assistant answers at this address than when this house was last in step. It may have been set up anew.');
  return t('This is another Home Assistant than the one this house was last in step with.');
}
/** "Cabin (homeassistant.local:8123)" */
export const namedText = (x: HaNamed): string => (x.name ? `${x.name} (${x.host})` : x.host);

export const sizeText = (bytes: number | null): string => sizeWords(bytes ?? 0, lang === 'sv');
/** The pictures, models and other files of the house, where they are not simply the same: one or a few sentences, or ''. */
export function filesNote(s: HaPartStatus): string {
  const c = s.files?.counts;
  if (!c) return '';
  if (!c.supported) return tn(c.total, 'The house names {n} picture or model. This Home Assistant cannot keep it before the Home Studio integration there is updated.', 'The house names {n} pictures and models. This Home Assistant cannot keep them before the Home Studio integration there is updated.');
  const send = c.notThere + c.changedHere, get = c.notHere + c.changedThere;
  return [send && tn(send, 'Home Assistant lacks {n} file.', 'Home Assistant lacks {n} files.'), get && tn(get, '{n} file there is not here.', '{n} files there are not here.'),
    c.ask && tn(c.ask, '{n} file is different in the two places.', '{n} files are different in the two places.'), c.missing && tn(c.missing, '{n} file that the house names was not found.', '{n} files that the house names were not found.'),
    c.tooLarge && tn(c.tooLarge, '{n} file is too large for Home Assistant.', '{n} files are too large for Home Assistant.'), c.notAllowed && tn(c.notAllowed, '{n} file is private or outside the folder, and stays here.', '{n} files are private or outside the folder, and stay here.')].filter(Boolean).join(' ');
}
/** A file that a step leaves where it is, and why; '' for one that it moves or that is the same. */
export function leftWords(f: HouseFile, step: 'send' | 'fetch' | 'publish'): string {
  const file = f.path, size = sizeText(f.here ?? f.there);
  switch (f.state) {
    case 'missing': return t('{file}: found neither here nor in Home Assistant', { file });
    case 'too-large': return t('{file} ({size}): too large. At most 60 MB for a file, and 300 MB and 300 files in all', { file, size });
    case 'not-allowed': return t('{file}: private, or a link out of the house’s folder', { file });
    case 'not-here': return step === 'send' ? t('{file}: not found here, so Home Assistant keeps the one it has', { file }) : '';
    case 'not-there': return step === 'fetch' ? t('{file}: only here', { file }) : '';
    default: return '';
  }
}
/** How a file differs, for the list of what differs and beside a tick. */
export function differsWords(f: HouseFile): string {
  const o = { file: f.path, here: sizeText(f.here), there: sizeText(f.there) };
  if (f.state === 'not-there') return t('{file} ({size}): only here', { file: f.path, size: o.here });
  if (f.state === 'not-here') return t('{file} ({size}): only in Home Assistant', { file: f.path, size: o.there });
  if (f.state !== 'differs') return leftWords(f, 'send');
  return f.side === 'here' ? t('{file}: changed here ({here} here, {there} there)', o) : f.side === 'there' ? t('{file}: changed in Home Assistant ({here} here, {there} there)', o) : t('{file}: another file ({here} here, {there} there)', o);
}

export type Act = 'send' | 'fetch' | 'combine' | 'publish' | 'differs';
/** The buttons of a state, in the order they stand, and the main one. Publishing is never the main one. */
export function actsOf(s: HaPartStatus): { acts: Act[]; main: Act | null } {
  if (s.state === 'not-reachable' || !s.draft) return { acts: [], main: null };
  // the same text there is not "in step" with it: sending or fetching says that this one is meant
  if (s.state === 'other-instance' && s.draft.source !== 'none') return { acts: ['differs', ...(s.draft.sameAsComputer && s.published.state === 'same' ? [] : ['publish' as const]), 'fetch', 'send'], main: null };
  if (s.draft.sameAsComputer) return { acts: s.published.state === 'same' ? [] : ['differs', 'publish'], main: null };
  if (s.draft.source === 'none') return { acts: ['publish', 'send'], main: s.state === 'other-instance' ? null : 'send' };
  if (s.state === 'computer-newer') return { acts: ['differs', 'publish', 'send'], main: 'send' };
  if (s.state === 'ha-newer') return { acts: ['differs', 'publish', 'fetch'], main: 'fetch' };
  if (s.state === 'both-changed' && s.canCombine) return { acts: ['differs', 'publish', 'fetch', 'send', 'combine'], main: 'combine' };
  // no start in common: the person chooses a side; a house that is only published there is not lost
  return { acts: ['differs', 'publish', 'fetch', 'send'], main: s.state === 'never-sent' && s.draft.source === 'published' ? 'send' : null };
}
/** What Publish asks for first, when the draft is not the house here. */
export const beforePublish = (s: HaPartStatus): Act => { const { main } = actsOf(s); return main ?? 'send'; };

export interface Row { title: string; what: string; when: string; badge: string; strong: boolean; /** who built what is published, and what runs in Home Assistant (#814) */ by?: string }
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
      : d.sameAsComputer ? (s.state === 'other-instance' ? t('The same house') : newest) : t('Another house') };
  const published: Row = { title: t('Published'), what: t('What the household sees on the dashboards'), when: p.state === 'none' ? t('Nothing yet') : at((when) => t('Published {when}', { when }), p.at, now), strong: false,
    badge: p.state === 'none' || p.state === 'unknown' ? '' : p.state === 'same' ? (s.state === 'computer-newer' ? behind(c?.published ?? c?.between) : s.state === 'in-step' ? step : t('As the draft')) : p.sameAsComputer ? t('As this computer') : c?.published ? tn(c.published, '{n} change apart', '{n} changes apart') : p.state === 'older' ? t('Older') : t('Another version') };
  const by = [p.builtBy && t('Built by Home Studio {version}.', { version: versionText(p.builtBy) }), s.editor && t('Home Assistant runs {version}.', { version: versionText(s.editor) })].filter(Boolean).join(' ');
  if (by) published.by = by;
  return [computer, draft, published];
}

/** What a refusal means for the person, and that nothing was done. */
export function refusedWords(code: string, why?: string): string {
  switch (code) {
    case 'ha': return whyWords(why);
    case 'server': case 'failed': return t('The local server does not answer. Start it again with the house’s folder, and look again.');
    case 'token': case 'readonly': case 'gone': case 'moved': return t('The local server no longer has this house. Start it with the house’s folder again.');
    case 'changed': case 'replace': case 'locked': case 'nothing': return t('Something changed since this was shown, so nothing was done. Look again.');
    case 'instance': return t('Nothing was done: this is not known to be the Home Assistant this house was last in step with. Look again.');
    case 'file': return t('The house file was changed by something else, so nothing was done. The editor takes that change in first. Look again in a moment.');
    case 'draft-differs': return t('The draft in Home Assistant is not the house here. Send or fetch first, then publish.');
    case 'history': return t('Nothing was done: the earlier version could not be kept in History first. Look at the folder’s free space and permissions.');
    case 'link': return t('Nothing was done: a folder beside the house is a link, and the local server does not write through links.');
    case 'denied': return t('Nothing was done: this computer does not allow writing in the house’s folder.');
    case 'full': return t('Nothing was done: there is no room left on this computer for the files.');
    case 'bytes': return t('Nothing was done: a file came from Home Assistant with other contents than it says. Send it again from the computer that has it.');
    case 'path': return t('Nothing was done: a file in Home Assistant has a name that is not written in the house’s folder.');
    case 'empty': return t('There is no house in Home Assistant to fetch.');
    case 'unread': return t('Nothing was done: one of the two houses cannot be read.');
    case 'context': return t('Nothing was done: the house in Home Assistant names a file for its neighbours that would replace another file here.');
    case 'no-base': return t('They cannot be combined: the house they both started from is not kept. Choose one of them.');
    case 'build': return t('The house could not be built, so there is nothing to publish. Run Check the house in the House tab.');
    case 'different': return t('Home Assistant refused it: a very different house is published there. If it should be replaced, publish from the Home Studio panel in Home Assistant, which asks about it.');
    case 'blocked': return t('This house needs a newer Home Studio integration in Home Assistant. Update it there first.');
    case 'publish': return t('Home Assistant answered, but what it shows now is not what was sent. Look at the dashboards, and at Published versions in the Home Studio panel there.');
    default: return t('It could not be done. Look again in a moment.');
  }
}
