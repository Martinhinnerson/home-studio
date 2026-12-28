// One answer for the three copies of a house (#810): the house on this computer, the draft in Home Assistant (what its
// Home Studio panel opens) and what is published (what the dashboards show). Pure: facts in, answer out; no clock, no
// file, no network. The command line gathers the facts in src/cli/ha-status.ts; the editor's dialog uses the same.
//
// Texts are compared by their hash, never by their time: a file that was only touched is not newer. Times are for reading.

import type { BuiltBy } from './built-by.ts';
import { otherThan, otherWords, type HaIdentity, type OtherInstance } from './ha-instance.ts';
import { sides, type FileCounts, type HouseFile } from './ha-files.ts';

/** The one answer. Stable names: scripts and the editor's dialog go by them. */
export const HA_STATES = [
  'in-step',              // the same house in all three
  'draft-newer',          // computer and draft are the same; what is published is older, or nothing is
  'published-differs',    // computer and draft are the same; something else was published later, or it cannot be ordered
  'computer-newer',       // changed here since the last sync, the draft is as it was
  'ha-newer',             // the draft changed in Home Assistant, nothing changed here
  'both-changed',         // both changed since the last sync
  'never-sent',           // this house was never sent to or fetched from this Home Assistant
  'other-instance',       // the last sync was with another Home Assistant, or it cannot be told if this is the same (`other`)
  'not-reachable',        // Home Assistant did not answer, refused, or is not set up here
] as const;
export type HaState = (typeof HA_STATES)[number];
/** What is published against the draft. `none`: nothing is published; `unknown`: Home Assistant did not say. */
export type PublishedState = 'same' | 'older' | 'differs' | 'none' | 'unknown';
export type Unreachable = 'not-set-up' | 'connect' | 'timeout' | 'token-refused' | 'no-integration' | 'error';
export type Place = 'computer' | 'draft' | 'published';
export type Step = 'push' | 'pull' | 'merge' | 'publish';

export interface HaFacts {
  /** the Home Assistant asked; null when none is set up */
  url: string | null;
  /** its id and name, when its integration gives them (#817) */
  instance?: string; name?: string;
  computer: { hash: string; at: string | null };
  lastSync: (HaIdentity & { revision: number; hash: string; at: string }) | null;
  /** the text of the last sync is kept, so both sides can be combined */
  canCombine: boolean;
  unreachable?: { why: Unreachable; message: string };
  /** `source` published: no draft is saved, the panel opens the published house */
  draft?: { hash: string | null; revision: number; at: string | null; source: 'draft' | 'published' | 'none' };
  /** the version the dashboards show; null: nothing published; absent: it could not be read. `hash`: of its house file */
  active?: { version: string; at: string | null; revision: number | null; hash: string | null;
    /** its files are those of the draft; absent: Home Assistant did not say. And who built it, when it says so (#814) */
    sameFiles?: boolean; builtBy?: BuiltBy } | null;
  /** the house's own files (#813), when it names any */
  files?: { counts: FileCounts; list: HouseFile[] };
}
export interface HaStatus {
  state: HaState;
  url: string | null;
  /** what that Home Assistant is called, when it says so */
  name?: string;
  /** the Home Assistant of the last sync, when this is another one or it cannot be told */
  other?: OtherInstance;
  /** the places that hold the newest house; empty when no one of them is */
  newest: Place[];
  /** what would bring them in step; null when nothing would, or a person has to choose a side */
  next: Step | null;
  /** `changed`: since the last sync; null: never synced with this Home Assistant */
  computer: { at: string | null; changed: boolean | null };
  draft: { at: string | null; revision: number; source: 'draft' | 'published' | 'none'; changed: boolean | null; sameAsComputer: boolean } | null;
  published: { state: PublishedState; version: string | null; at: string | null; revision: number | null; sameAsComputer: boolean; builtBy?: BuiltBy };
  /** the house's own files: how many are where, and each of them; absent when it names none. A house whose text is the same
   *  and whose files are not is not in step */
  files?: { counts: FileCounts; list: HouseFile[] };
  lastSync: { url: string; revision: number; at: string } | null;
  canCombine: boolean;
  unreachable?: { why: Unreachable; message: string };
}

const time = (s: string | null | undefined): string | null => (s && Number.isFinite(Date.parse(s)) ? s : null);

function publishedState(d: NonNullable<HaFacts['draft']>, a: HaFacts['active']): PublishedState {
  if (a === undefined) return 'unknown';
  if (a === null) return 'none';
  if (d.source !== 'draft') return 'same';                     // the panel opens the published house itself
  if (a.hash && a.hash === d.hash && a.sameFiles !== false) return 'same';
  // each version records the draft revision it was built from, when it was built from the draft
  if (a.revision !== null) return a.revision < d.revision ? 'older' : a.revision === d.revision && (!a.hash || a.hash === d.hash) ? 'same' : 'differs';
  const [was, is] = [time(a.at), time(d.at)];
  if (was && is) return Date.parse(is) > Date.parse(was) ? 'older' : 'differs';
  return a.hash ? 'differs' : 'unknown';
}

export function haStatusOf(f: HaFacts): HaStatus {
  const other = f.url === null ? undefined : otherThan(f.lastSync, { url: f.url, instance: f.instance }), sync = other ? null : f.lastSync;
  const base = {
    url: f.url, ...(f.name ? { name: f.name } : {}), ...(other ? { other } : {}), canCombine: f.canCombine && !other,
    lastSync: f.lastSync && { url: f.lastSync.url, revision: f.lastSync.revision, at: f.lastSync.at },
    computer: { at: time(f.computer.at), changed: sync ? f.computer.hash !== sync.hash : null },
    ...(f.files ? { files: f.files } : {}),
  };
  if (f.unreachable || !f.draft) {
    return { ...base, state: 'not-reachable', newest: [], next: null, draft: null, published: { state: 'unknown', version: null, at: null, revision: null, sameAsComputer: false },
      unreachable: f.unreachable ?? { why: 'error', message: 'Home Assistant did not say what it holds' } };
  }
  const d = f.draft, here = f.computer.hash, sameText = d.hash === here, a = f.active;
  // the text and the files together: which side has something the other lacks
  const by = sides({ same: sameText, here: base.computer.changed === true, there: !!sync && d.hash !== sync.hash }, f.files?.counts), same = sameText && !by.here && !by.there;
  const pub = publishedState(d, a);
  const published = { state: pub, version: a?.version ?? null, at: time(a?.at), revision: a?.revision ?? null, sameAsComputer: !!a?.hash && a.hash === here && (same || !sameText), ...(a?.builtBy ? { builtBy: a.builtBy } : {}) };
  const changed = sync ? d.hash !== sync.hash || by.there : null;
  if (sync) base.computer.changed ||= by.here;
  const out = (state: HaState, newest: Place[], next: Step | null): HaStatus => ({
    ...base, state, next, published, newest: [...newest, ...(newest.includes('computer') && published.sameAsComputer && !newest.includes('published') ? ['published' as const] : [])],
    draft: { at: time(d.at), revision: d.revision, source: d.source, changed, sameAsComputer: same },
  });
  if (other) return out('other-instance', [], null);
  if (d.hash === null) return sync ? out('computer-newer', ['computer'], 'push') : out('never-sent', ['computer'], 'push');
  if (same) {
    if (pub === 'older' || pub === 'none') return out('draft-newer', ['computer', 'draft'], 'publish');
    if (pub === 'differs') return out('published-differs', [], null);
    return out('in-step', pub === 'same' ? ['computer', 'draft', 'published'] : ['computer', 'draft'], null);
  }
  // the same text, and other files: they say by themselves which side has something
  const next = (): HaStatus => {
    if (!by.here) return out('ha-newer', ['draft', ...(pub === 'same' ? ['published' as const] : [])], 'pull');
    if (!by.there) return out('computer-newer', ['computer'], 'push');
    // where one text is as it was, that is the one both started with
    const canCombine = base.canCombine || sameText || (!!sync && (here === sync.hash || d.hash === sync.hash));
    return { ...out('both-changed', [], canCombine ? 'merge' : null), canCombine };
  };
  if (sameText) return next();
  // nothing to compare with: only a saved draft there can be lost, a published house is kept as a version
  if (!sync) return out('never-sent', [], d.source === 'draft' ? null : 'push');
  return next();
}

/** The answer in one short sentence, in English (the editor's words are its own, by the same names). */
export const HA_STATE_WORDS: Record<HaState, string> = {
  'in-step': 'In step: this computer, the draft and what is published are the same house',
  'draft-newer': 'The draft is newer than what is published',
  'published-differs': 'Something else is published than this computer and the draft hold',
  'computer-newer': 'This computer is newer',
  'ha-newer': 'Home Assistant is newer',
  'both-changed': 'Both changed since the last sync',
  'never-sent': 'This house was never sent to this Home Assistant',
  'other-instance': 'It is not known that this is the Home Assistant of the last sync',
  'not-reachable': 'Home Assistant is not reachable',
};
export function haStateWords(s: HaStatus): string {
  if (s.state === 'in-step' && s.published.state !== 'same') return 'This computer and the draft are the same house. Home Assistant did not say what is published';
  if (s.state === 'draft-newer' && s.published.state === 'none') return 'This computer and the draft are the same house, and it is not published yet';
  if (s.state === 'computer-newer' && s.draft?.source === 'none') return 'This computer is newer: Home Assistant no longer has a house';
  if (s.state === 'never-sent' && s.draft?.source === 'draft') return 'This house was never sent to this Home Assistant, which holds a draft of its own';
  if (s.state === 'other-instance' && s.other && s.url) { const w = otherWords(s.other, { url: s.url, name: s.name }); return w.charAt(0).toUpperCase() + w.slice(1); }
  return HA_STATE_WORDS[s.state];
}
/** "0.9 (a1b2c3d)", the commit in short, without the commit when it is not known. */
export const versionText = (b: { version: string; commit: string }): string => (b.commit && b.commit !== 'unknown' ? `${b.version} (${b.commit.slice(0, 7)})` : b.version);
