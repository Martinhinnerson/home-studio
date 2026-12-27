// The kind of the selected trees (#782): Round, Birch, Spruce or Pine, written as the file's `shape` through
// item.set, one undo step for all of them, each tree keeping its height (core/tree-kind.ts).

import type { Editor, Selection } from './editor.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { kindFields, TREE_KINDS, treeKind, type TreeKind } from '../core/tree-kind.ts';
import { mergedThing } from './component-logic.ts';
import { msg, t } from './i18n.ts';

const LABELS: Record<TreeKind, string> = { round: msg('Round|tree'), birch: msg('Birch'), conifer: msg('Spruce'), pine: msg('Pine') };

/** The selected items, when every one of them is a tree; else null. */
function trees(ed: Editor, sel: Selection[]): { uid: string; item: Record<string, unknown> }[] | null {
  const out = sel.map((s) => {
    const own = s.kind === 'item' && s.uid ? (ed.doc!.get(s.path) as Record<string, unknown> | undefined) : undefined;
    return own?.type === 'tree' ? { uid: s.uid!, item: mergedThing(ed.raw, own) as Record<string, unknown> } : null;
  });
  return out.length && out.every(Boolean) ? (out as { uid: string; item: Record<string, unknown> }[]) : null;
}

/** The row, or null when the selection is not only trees. None of the buttons is pressed when the trees differ. */
export function treeKindRow(ed: Editor, sel: Selection[], row: (label: string, ...controls: Node[]) => HTMLElement): HTMLElement | null {
  const found = trees(ed, sel);
  if (!found) return null;
  const kinds = new Set(found.map((x) => treeKind(x.item)));
  const seg = document.createElement('span');
  seg.className = 'seg tree-kind';
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', t('Kind|tree'));
  for (const kind of TREE_KINDS) {
    const on = kinds.size === 1 && kinds.has(kind);
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.kind = kind;
    b.textContent = t(LABELS[kind]);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.onclick = () => {
      const commands = (trees(ed, sel) ?? []).flatMap((x) => {
        const fields = kindFields(x.item, kind);
        return fields ? [{ op: 'item.set', id: x.uid, ...fields } as EditCommand] : [];
      });
      if (commands.length) ed.edit((d) => { applyCommands(d, commands); });
    };
    seg.append(b);
  }
  return row(t('Kind|tree'), seg);
}
