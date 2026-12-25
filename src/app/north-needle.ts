// Which way is north, while a turned building is drawn square to the screen (#603). Not shown otherwise: up on the
// plan is then what the house's own "North" setting says, as always.
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

export function mountNorthNeedle(ed: Editor): void {
  const el = document.createElement('div');
  el.className = 'north-needle';
  el.hidden = true;
  el.setAttribute('role', 'img');
  el.innerHTML = '<svg viewBox="-20 -20 40 40" width="36" height="36" aria-hidden="true"><g><path d="M0 -9 L5 11 L0 7 L-5 11 Z" fill="currentColor"/><text y="-11" text-anchor="middle" font-size="9" font-weight="700" fill="currentColor">N</text></g></svg>';
  ed.vp.el.append(el);
  const needle = el.querySelector('g')!, rendered = ed.vp.onRender;
  let shown = NaN;
  ed.vp.onRender = () => {
    rendered?.();
    const rot = ed.vp.mode === 'plan' && !ed.vp.filming ? ed.vp.placedAs?.rot ?? 0 : 0;
    const to = rot ? rot - (ed.house?.site.geo?.north ?? 0) : NaN;
    if (Object.is(to, shown)) return;
    shown = to;
    el.hidden = !rot;
    if (!rot) return;
    needle.setAttribute('transform', `rotate(${to})`);
    el.title = t('North. This building is drawn square to the screen; on the site it is turned {angle}°.', { angle: Math.round(rot * 100) / 100 });
    el.setAttribute('aria-label', el.title);
  };
}
