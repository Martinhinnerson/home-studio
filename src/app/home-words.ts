// Where the open house lives and whether it is saved there, in words (docs/saving-and-sync.md, #802). No page here:
// home-ui.ts shows them. "Saved" is only said of a house that is written to its home, never of a draft or a copy.
import type { Home, Lost, Source } from './files.ts';
import { t } from './i18n.ts';

export type HomeState = 'saved' | 'changed' | 'lost' | 'browser' | 'read' | 'none';

export interface HomeFacts {
  source: Pick<Source, 'name' | 'handle' | 'home' | 'kept'>;
  dirty: boolean;
  /** inside Home Assistant, where Save keeps a draft there */
  ha?: boolean;
  /** why Save automatically did not save the changes (auto-save.ts) */
  stopped?: { line: string; more: string } | null;
}

/** The home as it is now: a file handed over by a host page has only its name. */
export function homeOf(source: HomeFacts['source'], ha = false): Home | undefined {
  if (source.kept) return { file: source.name, kind: 'browser' };
  return source.home ?? (source.handle && !ha ? { file: source.name, kind: 'file' } : undefined);
}

export function homeState({ source, dirty, ha }: HomeFacts): HomeState {
  const home = homeOf(source, ha);
  if (!home) return 'none';
  if (source.kept) return dirty ? 'changed' : 'browser';
  if (source.handle) return dirty ? 'changed' : 'saved';
  if (home.kind === 'browser') return dirty ? 'changed' : 'read';      // opened where files cannot be written, not kept yet
  return home.kind === 'ha' ? 'none' : 'lost';
}

/** "house.yaml in Summer cottage" */
export function placeWords(home: Home): string {
  if (home.kind === 'ha') return t('the draft in Home Assistant');
  return home.folder ? t('{file} in {folder}', { file: home.file, folder: home.folder }) : home.file;
}

/** The line beside the house's name. `time`: when it was saved here, as the clock says it. */
export function homeLine(facts: HomeFacts, time = ''): string {
  const home = homeOf(facts.source, facts.ha), at = (words: string) => (time ? `${words} · ${time}` : words);
  switch (homeState(facts)) {
    case 'saved': return at(home!.kind === 'ha' ? t('Saved as the draft in Home Assistant') : t('Saved to {place}', { place: placeWords(home!) }));
    case 'changed': return facts.stopped ? facts.stopped.line : facts.source.kept || home!.kind === 'browser' ? t('Changes not saved yet') : `${t('Changes not saved yet')} · ${placeWords(home!)}`;
    case 'lost': return t('Not connected to its file');
    case 'browser': return t('Only in this browser');
    case 'read': return t('Opened from {place}, which this browser cannot change', { place: placeWords(home!) });
    default: return facts.ha ? t('Not saved as a draft in Home Assistant yet') : t('Not saved anywhere yet');
  }
}

/** What more there is to know, for the tooltip. */
export function homeMore(facts: HomeFacts): string {
  const home = homeOf(facts.source, facts.ha), state = homeState(facts);
  if (state === 'lost') return t('This house lives in {place}.', { place: placeWords(home!) });
  if (state === 'browser') return t('Clearing this browser’s data removes houses kept here. Download a copy of anything you want to keep.');
  if (state === 'none') return facts.ha ? '' : t('Save asks where the house will live. Until then your changes are kept as a draft in this browser.');
  if (state === 'changed' && facts.stopped) return facts.stopped.more;
  if (home!.kind === 'file' && (state === 'saved' || state === 'changed')) return t('Open the house’s folder instead of the file to get History and to have pictures saved with it.');
  return '';
}

/** What a finished save says. `moved`: the house was not there before. `newer`: edited again while it was written. */
export function savedWords(home: Home, o: { moved?: boolean; newer?: boolean } = {}): string {
  const said = home.kind === 'ha' ? t('Saved as the draft in Home Assistant') : t('Saved to {place}', { place: placeWords(home) });
  return [said, ...(o.moved ? [t('This house now lives there')] : []), ...(o.newer ? [t('Newer edits are not saved yet')] : [])].join('. ') + (o.moved || o.newer ? '.' : '');
}

/** The card and the question for a house that has lost its home: what is so, and what connects it again. */
export function lostWords(home: Home, lost: Lost | undefined): { title: string; text: string; act: string; pick: boolean } {
  const place = placeWords(home), name = home.folder ?? home.file, folder = !!home.folder;
  const pick = !lost?.at || lost.why !== 'refused' || !!lost.again;
  if (lost?.why === 'server') {
    return { title: t('This house lives in {place}', { place }), pick: false, act: t('Reconnect to {name}', { name }),
      text: t('The local server does not have that folder open now. Start the server with it, then reconnect.') };
  }
  const text = lost?.why === 'gone' ? t('It has been moved, renamed or deleted.')
    : lost?.again ? t('The browser was not given access to it.')
      : lost?.why === 'refused' ? t('The browser needs your OK before Home Studio can save there again.')
        : folder ? t('Choose that folder so that Home Studio can save there again.') : t('Choose that file so that Home Studio can save there again.');
  return { title: t('This house lives in {place}', { place }), text, pick,
    act: !pick || lost?.why === 'unsure' || !lost ? t('Reconnect to {name}', { name }) : folder ? t('Choose the folder again…') : t('Choose the file again…') };
}
