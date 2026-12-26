// Inside one of several buildings (#746): a button over the drawing that says which one and goes back to the whole plot.
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

export function mountBack(ed: Editor, setSite: () => void): void {
  let el: HTMLButtonElement | null = null, said = '';
  const sync = () => {
    const vp = ed.vp, b = !vp.site && !vp.roof ? vp.floors[vp.floor]?.building ?? '' : '';
    if (b === said) return;
    said = b;
    el?.remove();
    el = null;
    if (!b) return;
    el = h('button', { type: 'button', id: 'back-to-plot' }, t('← Whole plot'), h('small', {}, t('In {name}', { name: b }))) as HTMLButtonElement;
    el.onclick = setSite;
    document.getElementById('viewport')!.append(el);
  };
  // the floor on screen changes without the document or the selection doing so: look when the view is drawn
  const drawn = ed.vp.onRender;
  ed.vp.onRender = () => { drawn?.(); sync(); };
  ed.on(sync);
}
