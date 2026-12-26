// Trying a house and making a shed one in the Ctrl/⌘+K box (#746, #748): each calls what a button does. "Houses on the
// plot" is a House section (command-panels.ts); the names to search by are in command-list.ts.
import type { AddCommand } from './command-list.ts';
import { canBeHouse } from '../core/ops/from-shed.ts';
import type { Editor } from './editor.ts';
import { makeHouseOfShed } from './houses-panel.ts';
import { t } from './i18n.ts';
import { tryHouse } from './tryout-panel.ts';

export function plotHouseCommands(ed: Editor, add: AddCommand): void {
  add('try-house', t('House'), t('Try a house here…'), () => tryHouse(ed), { needs: { level: 'site', view: 'plan' } });
  const uid = ed.selection?.kind === 'item' ? ed.selection.uid : undefined;
  const it = uid ? (ed.doc?.raw() as any)?.site?.outdoor?.find((o: any) => o?.id === uid) : undefined;
  add('make-house', t('House'), t('Make this a house'), () => void makeHouseOfShed(ed, uid!), { reason: it && canBeHouse(it) ? '' : t('Select a shed first') });
}
