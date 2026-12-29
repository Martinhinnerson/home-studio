// "Repeat" (#854): copies of what is selected along a line. A small panel that leaves the drawing live: a number of
// copies and a spacing in a direction, or filling to an end point; a click or drag on the drawing turns the row or
// sets the end. The copies are previewed until "Create copies" makes them in one undo step; Escape or Cancel leaves
// nothing. What can be repeated, where the copies go and the commands: repeat-logic.ts.
import { dragEscape } from './drag-escape.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { uidKey } from '../core/normalize.ts';
import type { Item } from '../core/spec.ts';
import { standing } from '../geom/outdoor-level.ts';
import { showLength } from '../core/display-units.ts';
import { applyCommands } from './commands.ts';
import type { Editor } from './editor.ts';
import { elevation } from './elevation.ts';
import { t } from './i18n.ts';
import { lengthInput } from './length-input.ts';
import { polyline, marker, ACCENT } from './overlay.ts';
import { PHONE } from './panel-layout.ts';
import { sheetLower } from './phone-sheet.ts';
import * as logic from './repeat-logic.ts';
import { onAxis } from './tool-base.ts';
import { OK, toolOverlay } from './tool-overlay.ts';
import { r3, type P } from './snap.ts';
import { rawGrade } from '../core/within.ts';

/** What the selection would repeat; null when the button is not for it. */
export const repeatable = (ed: Editor): logic.RepeatThing[] | null =>
  (ed.doc && !ed.alternative ? logic.repeatThings(ed.raw, ed.selected.map((s) => s.path)) : null);

let close: (() => void) | null = null;
/** Ends the repeat that is open, if one is: nothing is made. */
export const closeRepeat = (): void => close?.();
const heard = new WeakSet<Editor>();

export function openRepeat(ed: Editor): void {
  closeRepeat();
  const things = repeatable(ed);
  if (!things) return ed.toast(t('Select something that can be copied'));
  if (!heard.has(ed)) {
    heard.add(ed);
    ed.on((what) => { if (what === 'doc' || what === 'selection') closeRepeat(); });
  }
  const vp = ed.vp, ov = toolOverlay(vp), origin = logic.originOf(things), spacing0 = logic.firstSpacing(things);
  const metricText = spacing0 === 0.6 ? '60 cm' : `${spacing0} m`;
  const alikeOk = logic.canKeepAlike(ed.raw, things);

  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog repeat-panel';
  dialog.setAttribute('aria-labelledby', 'repeat-title');
  dialog.innerHTML = `
    <form novalidate>
      <h3 id="repeat-title">${t('Repeat')}</h3>
      <label>${t('How')}
        <select name="way"><option value="row">${t('Count and spacing')}</option><option value="fill">${t('Fill between two points')}</option></select>
      </label>
      <label data-for="row">${t('Axis')}
        <select name="axis">
          <option value="0">+X</option><option value="180">−X</option>
          <option value="90">+Y</option><option value="-90">−Y</option>
          <option value="" hidden>${t('Turned')}</option>
        </select>
      </label>
      <label data-for="row">${t('Direction in degrees')} <input name="angle" type="number" step="15" value="0"></label>
      <label data-for="fill">${t('Set by')}
        <select name="by"><option value="count">${t('Number of copies')}</option><option value="spacing">${t('Spacing')}</option></select>
      </label>
      <label data-field="spacing">${t('Centre spacing')} <input name="spacing" type="text"></label>
      <label data-field="count">${t('Additional copies')} <input name="count" type="number" min="1" max="${logic.MAX_COPIES}" value="3"></label>
      <p class="sub" data-hint="row">${t('Click or drag on the drawing to turn the row.')}</p>
      <p class="sub" data-hint="fill">${t('Click or drag on the drawing to set the end point.')}</p>
      <p class="sub" role="status"></p>
      <label class="tick" ${alikeOk ? '' : 'hidden'}><input name="alike" type="checkbox"> ${t('Keep them alike')}</label>
      <p class="sub">${t('Copies omit Home Assistant bindings.')}</p>
      <div role="alert"></div>
      <div class="actions">
        <button type="button">${t('Cancel')}</button>
        <button type="submit">${t('Create copies')}</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form')!;
  const field = <T extends HTMLElement = HTMLInputElement>(name: string) => form.querySelector<T>(`[name=${name}]`)!;
  const way = field<HTMLSelectElement>('way'), axis = field<HTMLSelectElement>('axis'), angle = field('angle');
  const by = field<HTMLSelectElement>('by'), spacing = field('spacing'), count = field('count'), alike = field('alike');
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const alert = form.querySelector<HTMLElement>('[role=alert]')!, status = form.querySelector<HTMLElement>('[role=status]')!;
  spacing.value = showLength(spacing0, () => metricText);

  let offsets: P[] = [];
  let end: P = [r3(origin[0] + spacing0 * 3), origin[1]];

  // --- the preview --------------------------------------------------------------------------------

  const floorZ = () => vp.floorZ() + 0.04;
  const height = (thing: logic.RepeatThing, at: P): number => {
    if (vp.drafting) return floorZ();
    if (!thing.site) return floorZ() + (elevation(ed.doc!, thing.path)?.base ?? 0);
    const site = ed.house?.site, grid = site?.terrain && solveTerrain(site);
    return (grid ? groundAt(grid, at[0], at[1]) : rawGrade(ed.raw)) + 0.05 + Number((ed.house ? standing(ed.house, { ...thing.item, at } as unknown as Item) : thing.item).z ?? 0);
  };
  const clear = () => { ov.clear('repeat-row-'); ov.clear('repeat-end'); };
  const draw = () => {
    clear();
    offsets.forEach((o, k) => things.forEach((thing, j) => {
      const z = height(thing, [thing.anchor[0] + o[0], thing.anchor[1] + o[1]]);
      ov.set(`repeat-row-${k}${things.length > 1 ? '-' + j : ''}`,
        polyline(thing.shape.points.map(([x, y]) => [x + o[0], y + o[1], z]), OK, thing.shape.closed));
    }));
    if (way.value === 'fill') {
      const z = height(things[0]!, end);
      ov.set('repeat-end-line', polyline([[origin[0], origin[1], z], [end[0], end[1], z]], ACCENT));
      ov.set('repeat-end', marker([end[0], end[1], z], ACCENT, Math.max(0.05, 6 * vp.metresPerPixel())));
    }
  };

  const problemText = (p: logic.RowProblem): string => p === 'count' ? t('Enter 1 to {max} additional copies.', { max: logic.MAX_COPIES })
    : p === 'many' ? t('At most {max} new things at a time.', { max: logic.MAX_COPIES })
    : p === 'short' ? t('The end point is too near: move it or use a smaller spacing.') : t('Enter a spacing.');
  const update = () => {
    const fill = way.value === 'fill';
    const spaced = !fill || by.value === 'spacing', counted = !fill || by.value === 'count';
    for (const e of form.querySelectorAll<HTMLElement>('[data-for], [data-hint]')) e.hidden = (e.dataset.for ?? e.dataset.hint) !== way.value;
    spacing.closest('label')!.hidden = !spaced;
    count.closest('label')!.hidden = !counted;
    const length = spaced ? lengthInput(spacing.value, { min: 0.001 }) : null;
    let row: logic.Row | null = null, message = '';
    if (length && !length.ok) message = length.message;
    else {
      const gap = length?.ok ? length.metres : 0, n = count.valueAsNumber;
      row = fill ? logic.fillOffsets(origin, end, by.value === 'count' ? { count: n } : { spacing: gap }, things.length)
        : logic.rowOffsets(n, gap, Number(angle.value) || 0, things.length);
      if ('problem' in row) message = problemText(row.problem);
    }
    alert.textContent = message;
    offsets = row && 'offsets' in row ? row.offsets : [];
    submit.disabled = !offsets.length;
    status.textContent = !fill || !offsets.length ? ''
      : by.value === 'count' ? t('{length} between centres', { length: showLength(Math.hypot(...offsets[0]!)) })
      : t('{n} copies', { n: offsets.length });
    draw();
  };

  // --- the drawing: a click or drag turns the row, or sets the end ----------------------------------

  const canvas = (target: EventTarget | null) => target instanceof HTMLCanvasElement && vp.el.contains(target);
  let pointer: number | null = null;
  let offEscape = () => {};
  const place = (ev: PointerEvent) => {
    const hit = things[0]!.site ? vp.sitePoint(ev, ed.house?.site) : vp.floorPoint(ev);
    if (!hit) return;
    let p: P = [hit[0], hit[1]];
    if (ev.shiftKey) p = onAxis(origin, p);
    if (way.value === 'fill') {
      const g = ev.altKey ? 0 : ed.gridStep;
      end = [r3(g ? Math.round(p[0] / g) * g : p[0]), r3(g ? Math.round(p[1] / g) * g : p[1])];
    } else {
      if (Math.hypot(p[0] - origin[0], p[1] - origin[1]) < 0.01) return;
      let deg = (Math.atan2(p[1] - origin[1], p[0] - origin[0]) * 180) / Math.PI;
      deg = ev.altKey ? Math.round(deg * 10) / 10 : Math.round(deg / 15) * 15;
      if (deg === -180) deg = 180;
      angle.value = String(deg + 0);
      syncAxis();
    }
    update();
  };
  const syncAxis = () => { axis.value = ['0', '180', '90', '-90'].includes(angle.value) ? angle.value : ''; };
  const swallow = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); };
  const onDown = (ev: PointerEvent) => {
    if (ev.button !== 0 || !ev.isPrimary || !canvas(ev.target)) return;
    swallow(ev);
    pointer = ev.pointerId;
    const before = { end, angle: angle.value };
    offEscape();
    offEscape = dragEscape(() => {             // the row turns back; the panel stays open (#866)
      if (pointer === null) return false;
      pointer = null;
      end = before.end;
      angle.value = before.angle;
      syncAxis();
      update();
      return true;
    });
    place(ev);
  };
  const onMove = (ev: PointerEvent) => { if (ev.pointerId === pointer) { swallow(ev); place(ev); } };
  const onUp = (ev: PointerEvent) => { if (ev.pointerId === pointer) { swallow(ev); pointer = null; offEscape(); } };
  const onClick = (ev: MouseEvent) => { if (canvas(ev.target)) swallow(ev); };
  const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { swallow(ev); done(); } };
  const events: [string, (ev: any) => void][] = [['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp], ['click', onClick], ['dblclick', onClick], ['keydown', onKey]];
  for (const [type, fn] of events) window.addEventListener(type, fn, true);
  const onLeft = () => done();
  window.addEventListener('home-studio:tool-left', onLeft);

  const done = () => {
    if (close !== done) return;
    close = null;
    offEscape();
    for (const [type, fn] of events) window.removeEventListener(type, fn, true);
    window.removeEventListener('home-studio:tool-left', onLeft);
    clear();
    dialog.close();
    dialog.remove();
  };
  close = done;

  // --- making them ----------------------------------------------------------------------------------

  form.addEventListener('input', (ev) => {
    if (ev.target === axis) angle.value = axis.value;
    else if (ev.target === angle) syncAxis();
    update();
  });
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!offsets.length || !ed.doc) return;
    const keep = alikeOk && alike.checked, sources = things, cmds = logic.copyCommands(ed.raw, sources, offsets);
    let failed = '';
    const ok = ed.edit((d) => {
      try {
        const made = applyCommands(d, cmds, false, { maxOps: logic.MAX_COPIES }).filter((c: any) => c.op === 'item.copy') as any[];
        if (!keep) return;
        const ids = sources.map((_, j) => made.filter((__, i) => i % sources.length === j).map((c) => String(c.id)));
        const more = logic.alikeCommands(d.raw(), sources, ids);
        if (more.length) applyCommands(d, more, false, { maxOps: more.length });
      } catch (e) { failed = (e as Error).message; throw e; }
    });
    if (ok) done();
    else alert.textContent = failed || ed.refusal || t('the change was refused');
  };
  form.querySelector<HTMLButtonElement>('[type=button]')!.onclick = done;
  dialog.onkeydown = (event) => event.stopPropagation();

  // the panel of a phone is a sheet under the drawing: lowered, so the row and this panel have room
  sheetLower();
  document.body.append(dialog);
  const at = vp.el.getBoundingClientRect();
  if (matchMedia(PHONE).matches) Object.assign(dialog.style, { left: '8px', right: '8px', bottom: `${Math.max(8, innerHeight - at.bottom + 8)}px`, maxHeight: `${Math.max(220, at.height * 0.6)}px` });
  else Object.assign(dialog.style, { left: 'auto', right: `${Math.max(8, innerWidth - at.right + 56)}px`, top: `${at.top + 64}px`, maxHeight: `${Math.max(220, at.height - 80)}px` });
  dialog.show();
  // a panel across a phone may cover what is being repeated: the drawing moves up until it is seen above the panel
  if (matchMedia(PHONE).matches) for (let i = 0; i < 4; i++) {      // in 3D a step is only about right
    const y = at.top + vp.toScreen([origin[0], origin[1], height(things[0]!, origin)])[1], top = dialog.getBoundingClientRect().top;
    if (y < top - 24) break;
    vp.panBy(0, ((at.top + top) / 2 - y) * vp.metresPerPixel());
  }
  update();
  if (matchMedia('(pointer: fine)').matches) { spacing.focus(); spacing.select(); }
}
