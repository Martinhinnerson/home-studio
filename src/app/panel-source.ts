// "From <file>" on a building placed from another house file (#641), in the building's section of the House tab.
// When the house's own reader can read that file (the development server, an opened folder) and it changed since,
// a badge says so and "Update from file…" shows what building.refresh would change, with the conflicts (confirmed
// measurements here, kept) and the edits made here that the file replaces, before it is applied as one undo step.
// Inside Home Assistant (?host=ha) there are no files to read: only "From <file>".
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { askCareful } from './ask-dialog.ts';
import { inHomeAssistant } from './hosted.ts';
import { readSource, refreshSummary, sourceOfBuilding } from './building-source-logic.ts';
import { HouseDocument } from '../core/document.ts';
import { t } from './i18n.ts';

/** The block for building `building`, or null when it has no link to a file. */
export function sourceBlock(ed: Editor, building: string): HTMLElement | null {
  const raw = ed.doc?.raw();
  const link = raw ? sourceOfBuilding(raw, building) : null;
  if (!link) return null;
  const el = h('div', { class: 'building-source', 'data-building-source': building },
    h('span', { title: t('The house file this building was placed from, relative to this one') }, t('From {file}', { file: link.file }))) as HTMLElement;
  if (inHomeAssistant()) return el;
  void readSource(ed.source?.readFile, link).then((s) => {
    if (s.state !== 'changed') return;
    const badge = h('span', { class: 'building-source-badge', 'data-source-changed': '' }, t('Changed in its file'));
    const go = h('button', { type: 'button', 'data-source-update': '' }, t('Update from file…')) as HTMLButtonElement;
    go.onclick = () => void update(ed, building);
    el.append(' ', badge, ' ', go);
  });
  return el;
}

async function update(ed: Editor, building: string): Promise<void> {
  const raw = ed.doc?.raw(), link = raw ? sourceOfBuilding(raw, building) : null;
  if (!ed.doc || !link) return;
  const s = await readSource(ed.source?.readFile, link);
  if (s.state === 'unreadable') { ed.toast(t('{file} cannot be read', { file: link.file })); return; }
  const cmd = { op: 'building.refresh', building, text: s.text } as unknown as EditCommand;
  // what it would change, on a copy
  let change: Record<string, any>;
  try {
    const trial = HouseDocument.parse(ed.doc.toString());
    change = applyCommands(trial, [cmd]).find((x) => x.op === 'building.refresh') ?? {};
  } catch (e) { ed.toast(t('{building} cannot be updated from {file}: {why}', { building, file: link.file, why: (e as Error).message })); return; }
  if (!await askCareful(t('Update {building} from {file}?', { building, file: link.file }), refreshSummary(change), t('Update'))) return;
  ed.edit((d) => { applyCommands(d, [cmd]); });
}
