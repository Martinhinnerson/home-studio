// The way in to "Walk round and link" (#323): the walk itself (walk-link.ts) is fetched when somebody starts it, so that
// opening a house stays quick (#985).
import { inPanel } from '../ha/panel-channel.ts';
import type { Editor } from './editor.ts';
import { fetchFeatures } from './hosted.ts';
import { t } from './i18n.ts';

/** Whether there is a Home Assistant to listen to here: its own panel, or a server that can reach one. */
export const canWalk = (): Promise<boolean> => (inPanel() ? Promise.resolve(true) : fetchFeatures().then(async (r) => r.ok && (await r.json()).ha === true).catch(() => false));

export async function openWalkLink(ed: Editor, o: { connect?: () => void } = {}): Promise<void> {
  const { session } = ed, m = await import('./walk-link.ts').catch(() => null);
  if (!m) return ed.toast(t('This part could not be loaded. Reload the page.'));
  if (ed.session === session) m.openWalkLink(ed, o);      // another house was opened meanwhile: not asked for there
}
