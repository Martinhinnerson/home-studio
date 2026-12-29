// File > Drawing sheets (#444, over #230): several views on one page, each at a drawing scale, with a live
// preview that is the SVG that is exported. The sheets are in the house file; every change is a sheet.* command,
// one undo step each. A view is moved, never stretched; one that does not fit at its scale is said so.

import { dragEscape } from './drag-escape.ts';
import type { SheetSpec, SheetViewSpec } from '../core/sheets.ts';
import type { House } from '../core/spec.ts';
import { SCALES, type DrawingLayer } from '../export/drawing.ts';
import { writePdf } from '../export/pdf-write.ts';
import { missingLetters, pdfFonts } from './pdf-fonts.ts';
import { overrideLayers, PRESETS, type PresetName } from '../export/presets.ts';
import { composeSheet, sheetSet, type ComposedSheet } from '../export/sheets.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { layerSpec } from './drawing-choices.ts';
import { presetPicker } from './drawing-picker.ts';
import type { Editor } from './editor.ts';
import { downloadBytes } from './files.ts';
import { lang, msg, t, tn } from './i18n.ts';
import { swedishComing } from './lang/pack.ts';
import { wordsFor } from './swedish-file.ts';
import { languageSelect, sheetLanguage } from './sheet-names.ts';
import { facadeNames } from './facade-options.ts';
import { parseFacade } from '../export/facade.ts';
import { facadeFiles } from './facade-files.ts';
import { looseChoice } from './loose-choice.ts';
import type { FacadeModels } from '../export/facade-things.ts';
import { h } from './panel.ts';
import { plannedChoice } from './planned-choice.ts';
import { freeSpot, fullBox, pageOf, problemsOf, viewName, wallChoices, type WallChoice } from './sheet-model.ts';

const KINDS = { plan: msg('Floor plan'), section: msg('Section'), elevation: msg('Wall elevation'), facade: msg('Facade') };
type Kind = keyof typeof KINDS;
const HIDDEN: DrawingLayer[] = ['north', 'scalebar'];      // a view on a sheet has its own scale bar
const CHECK = 'home-studio:sheet-check';      // '0': leave "Check measurements on site" out, remembered on this computer
const checkKept = () => { try { return localStorage.getItem(CHECK) !== '0'; } catch { return true; } };
const fileBase = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[\s.]+|\s+$/g, '') || 'house';

const button = (text: string, attrs: Record<string, string>, fn: () => void) => {
  const b = h('button', { type: 'button', ...attrs }, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
};
function choice(attrs: Record<string, string>, options: [string, string][], value: string, fn: (v: string) => void): HTMLSelectElement {
  const s = h('select', attrs, ...options.map(([v, label]) => h('option', { value: v }, label))) as HTMLSelectElement;
  s.value = value;
  s.onchange = () => fn(s.value);
  return s;
}
function field(attrs: Record<string, string>, value: string, fn: (v: string) => void): HTMLInputElement {
  const i = h('input', attrs) as HTMLInputElement;
  i.value = value;
  i.onchange = () => fn(i.value.trim());
  return i;
}

export function sheetsDialog(ed: Editor): void {
  let sheetId = '', selected = 0, layersOpen = false, url = '', said = '', failed = '';
  const add = { kind: 'plan' as Kind, which: '', scale: '100' };
  let wallsFor = '', walls: WallChoice[] = [];
  let house: House, composed: ComposedSheet | null = null;

  const head = h('div', { class: 'sl-head' }), list = h('section', { class: 'sl-sheets' }), stage = h('section', { class: 'sl-stage' }), side = h('section', { class: 'sl-side' });
  const dialog = h('dialog', { class: 'sheet-dialog sheet-layout', 'aria-labelledby': 'sheet-layout-title' }, head, h('div', { class: 'sl-body' }, list, stage, side)) as HTMLDialogElement;

  const specs = (): SheetSpec[] => house.sheets ?? [];
  const sheet = () => specs().find((s) => s.id === sheetId);
  const wallList = (): WallChoice[] => {
    const key = JSON.stringify(ed.raw.floors);
    if (key !== wallsFor) { wallsFor = key; walls = wallChoices(house, ed.raw); }
    return walls;
  };
  const hasElevation = () => sheet()?.views.some((v) => v.view === 'elevation');
  const nameOf = (v: SheetViewSpec) => viewName(house, v, v.view === 'elevation' ? wallList() : []);

  /** One step of undo. A refusal is said here: the editor's own message is behind the dialog. */
  function run(commands: EditCommand[], message = ''): boolean {
    said = message; failed = '';
    const ok = ed.edit((d) => { applyCommands(d, commands); });
    if (!ok) { failed = ed.refusal; said = ''; }
    render();
    return ok;
  }
  const setSheet = (fields: Record<string, unknown>) => run([{ op: 'sheet.set', id: sheetId, ...fields } as EditCommand]);
  const setView = (index: number, fields: Record<string, unknown>) => run([{ op: 'sheet.view.set', sheet: sheetId, index, ...fields } as EditCommand]);

  /** Moves a view to [x, y] mm. The others get their places written too, so moving one never shifts another. */
  function move(index: number, at: [number, number]): void {
    const spec = sheet()!;
    const commands = (composed?.views ?? []).filter((p) => p.index - 1 !== index && !spec.views[p.index - 1]!.at)
      .map((p) => ({ op: 'sheet.view.set', sheet: sheetId, index: p.index - 1, at: [p.box[0], p.box[1]] } as EditCommand));
    selected = index;
    run([...commands, { op: 'sheet.view.set', sheet: sheetId, index, at: [Math.round(at[0]), Math.round(at[1])] } as EditCommand]);
  }

  function addView(): void {
    const spec = sheet()!, scale = Number(add.scale);
    const v: Record<string, unknown> = { view: add.kind, scale };
    if (add.kind === 'plan') v.floor = add.which;
    else if (add.kind === 'section') v.section = add.which;
    else if (add.kind === 'facade') {
      const { side, building } = parseFacade(house, add.which);
      Object.assign(v, { side, ...(building ? { building } : {}) });
    } else {
      const w = wallList()[Number(add.which)]!;
      Object.assign(v, { wall: w.wall, face: w.face, floor: w.floor, title: w.label });
    }
    // try it on the sheet to learn its size, then put it where it is clear of the others
    const trial = composeSheet(house, ed.raw, { ...spec, views: [...spec.views, { ...v, at: [0, 0], src: 'new' } as unknown as SheetViewSpec] }, { ...words(), models });
    const own = trial.views.find((p) => p.index === spec.views.length + 1);
    if (own) {
      const box = fullBox(own, v.title as string | undefined);
      const taken = trial.views.filter((p) => p !== own).map((p) => fullBox(p, spec.views[p.index - 1]!.title));
      const { area } = pageOf(spec);
      v.at = freeSpot(area, taken, box[2] - box[0], box[3] - box[1]) ?? [area[0], area[1]];
    }
    selected = spec.views.length;
    run([{ op: 'sheet.view.add', sheet: sheetId, ...v } as EditCommand]);
  }

  function newSheet(): void {
    const before = specs().length;
    if (!run([{ op: 'sheet.add' } as EditCommand], t('New sheet added.'))) return;
    sheetId = specs()[before]!.id;
    selected = 0;
    render();
  }

  // the title block's line, as in the other two export dialogs; the preview shows the choice
  let check = checkKept();
  let planned = false;      // "Include planned parts" (#843): off each time the dialog opens
  let chosen: string | undefined;                          // the language, once picked here
  const words = () => sheetLanguage(ed.raw, lang, chosen);
  function languageBox(): HTMLElement {
    const el = languageSelect(words().language);
    el.dataset.key = 'language';
    el.onchange = () => { chosen = el.value; said = failed = ''; render(); };
    return h('label', { class: 'sl-check' }, h('span', {}, t('Language on the drawing')), el);
  }
  function plannedBox(): HTMLElement {
    const c = plannedChoice(house, 'sheet-layout');
    c.box.checked = planned;
    c.box.dataset.key = 'planned';
    c.box.onchange = () => { planned = c.box.checked; said = failed = ''; render(); };
    return c.row;
  }
  function checkBox(): HTMLElement {
    const box = h('input', { type: 'checkbox', name: 'check', 'data-key': 'check' }) as HTMLInputElement;
    box.checked = check;
    box.onchange = () => {
      check = box.checked;
      try { localStorage.setItem(CHECK, check ? '1' : '0'); } catch { /* private mode */ }
      said = failed = '';
      render();
    };
    return h('label', { class: 'sl-check' }, box, h('span', {}, t('“Check measurements on site” line')));
  }

  async function exportFile(what: 'pdf' | 'svg' | 'all'): Promise<void> {
    try {
      await reading;
      await wordsFor(words().language);
      const now = ed.fileDoc!.house({ dir: '.' }), title = now.name || 'House';
      let name: string, problems: number, missing: string[] = [];
      const save = async (svgs: string[], pdfTitle: string) => { const w = await writePdf(svgs, pdfTitle, pdfFonts); missing = w.missing; downloadBytes(name, w.bytes, 'application/pdf'); };
      if (what === 'all') {
        const set = sheetSet(now, ed.raw, { check, planned, models, ...words() });
        name = `${fileBase(title)}-sheets.pdf`;
        problems = set.problems.length;
        await save(set.sheets.map((s) => s.svg), set.pdfTitle);
      } else {
        const c = composeSheet(now, ed.raw, now.sheets!.find((s) => s.id === sheetId)!, { check, planned, models, ...words() });
        name = `${fileBase(title)}-sheet-${fileBase(c.number)}.${what}`;
        problems = c.problems.length;
        if (what === 'svg') downloadBytes(name, new TextEncoder().encode(c.svg), 'image/svg+xml');
        else await save([c.svg], `${title} · ${c.number} ${c.title}`);
      }
      said = t('Exported {name}', { name }) + (problems ? ` · ${tn(problems, '{n} problem is left in it, outlined in red.', '{n} problems are left in it, outlined in red.')}` : '') + (missing.length ? ` · ${missingLetters(missing)}` : '');
      failed = '';
    } catch (e) { said = ''; failed = t('Could not export: {n}', { n: (e as Error).message }); }
    render();
  }

  // --- the parts ------------------------------------------------------------------------------------------------
  function drawHead(): void {
    head.replaceChildren(h('h2', { id: 'sheet-layout-title' }, t('Drawing sheets')),
      button(t('Undo'), { 'data-key': 'undo' }, () => { said = ''; ed.undo(); }),
      button(t('Redo'), { 'data-key': 'redo' }, () => { said = ''; ed.redo(); }),
      button(t('Close'), { 'data-key': 'close', class: 'sl-close' }, () => dialog.close()));
  }

  function drawList(): void {
    const items = specs().map((s) => {
      const b = button(`${s.number} · ${s.title ?? t('Untitled sheet')}`, { 'data-sheet': s.id, 'data-key': `sheet-${s.id}`, 'aria-pressed': String(s.id === sheetId) }, () => { sheetId = s.id; selected = 0; said = failed = ''; render(); });
      return h('li', {}, b);
    });
    list.replaceChildren(h('h3', {}, t('Saved sheets')), ...(items.length ? [h('ul', {}, ...items)] : [h('p', {}, t('No sheets yet.'))]),
      button(t('New sheet'), { 'data-key': 'new', class: 'on' }, newSheet));
  }

  function drawStage(spec: SheetSpec | undefined): void {
    if (url) URL.revokeObjectURL(url);
    url = '';
    const status = h('p', { role: 'status' }, said), alert = h('p', { role: 'alert' }, failed);
    if (!spec || !composed) { stage.replaceChildren(status, alert); return; }
    const c = composed, page = pageOf(spec);
    const img = h('img', { alt: t('Preview of the sheet'), class: 'sl-preview', draggable: 'false' }) as HTMLImageElement;
    img.src = url = URL.createObjectURL(new Blob([c.svg], { type: 'image/svg+xml' }));
    const paper = h('div', { class: 'sl-paper', style: `aspect-ratio:${page.w}/${page.h};width:min(100%, calc(62vh * ${(page.w / page.h).toFixed(4)}))` }, img);
    for (const p of c.views) {
      const i = p.index - 1, v = spec.views[i]!, box = fullBox(p, v.title);
      const handle = h('button', {
        type: 'button', class: 'sl-view', 'data-view-handle': String(i), 'data-key': `handle-${i}`, 'aria-pressed': String(i === selected),
        'aria-label': t('View {n}: {name}, 1:{scale}. Drag or use the arrow keys to move it.', { n: p.index, name: nameOf(v), scale: p.scale }),
        style: `left:${box[0] / page.w * 100}%;top:${box[1] / page.h * 100}%;width:${(box[2] - box[0]) / page.w * 100}%;height:${(box[3] - box[1]) / page.h * 100}%`,
      }) as HTMLButtonElement;
      drag(handle, paper, page, box, i);
      paper.append(handle);
    }
    const problems = problemsOf(c, (n) => nameOf(spec.views[n - 1]!));
    stage.replaceChildren(paper,
      h('p', { class: 'sl-info' }, `${spec.size} ${spec.orientation === 'landscape' ? t('Landscape') : t('Portrait')} · ${t('Print at 100% for accurate measurements.')}`),
      ...(problems.length ? [h('ul', { class: 'sl-problems', role: 'alert' }, ...problems.map((p) => h('li', {}, p)))] : []),
      checkBox(), plannedBox(), languageBox(),
      h('div', { class: 'sl-export' },
        button(t('Download PDF'), { 'data-key': 'pdf', class: 'on' }, () => exportFile('pdf')),
        button(t('Download SVG'), { 'data-key': 'svg' }, () => exportFile('svg')),
        ...(specs().length > 1 ? [button(t('All sheets as PDF'), { 'data-key': 'all' }, () => exportFile('all'))] : [])),
      status, alert);
  }

  function drag(handle: HTMLButtonElement, paper: HTMLElement, page: ReturnType<typeof pageOf>, box: number[], i: number): void {
    const [x, y, x1, y1] = box as [number, number, number, number];
    const clamped = (dx: number, dy: number): [number, number] => [Math.min(Math.max(x + dx, 0), Math.max(0, page.w - (x1 - x))), Math.min(Math.max(y + dy, 0), Math.max(0, page.h - (y1 - y)))];
    handle.onpointerdown = (down) => {
      if (down.button !== 0) return;
      down.preventDefault();
      handle.focus();
      handle.setPointerCapture(down.pointerId);
      const k = page.w / paper.getBoundingClientRect().width;
      let at: [number, number] | null = null;
      const off = dragEscape(() => {
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
        handle.releasePointerCapture(down.pointerId);
        Object.assign(handle.style, was);
        handle.classList.remove('dragging');
        off();
        return true;
      });
      const was = { left: handle.style.left, top: handle.style.top };
      handle.onpointermove = (ev) => {
        const dx = (ev.clientX - down.clientX) * k, dy = (ev.clientY - down.clientY) * k;
        if (!at && Math.hypot(ev.clientX - down.clientX, ev.clientY - down.clientY) < 4) return;
        at = clamped(dx, dy);
        handle.style.left = `${at[0] / page.w * 100}%`;
        handle.style.top = `${at[1] / page.h * 100}%`;
        handle.classList.add('dragging');
      };
      handle.onpointerup = handle.onpointercancel = (ev) => {
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
        off();
        if (at && ev.type === 'pointerup') move(i, at);
        else { selected = i; render(); }
      };
    };
    handle.onclick = (ev) => { if (ev.detail === 0) { selected = i; render(); } };   // Enter and Space
    handle.onkeydown = (ev) => {
      const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[ev.key];
      if (!d) return;
      ev.preventDefault();
      const step = ev.shiftKey ? 10 : 1;
      move(i, [x + d[0] * step, y + d[1] * step]);
    };
  }

  function viewEditor(spec: SheetSpec, i: number): HTMLElement {
    const v = spec.views[i]!, placed = composed?.views.find((p) => p.index === i + 1);
    const at = v.at ?? (placed ? [placed.box[0], placed.box[1]] : [0, 0]);
    const parts: (Node | string)[] = [
      h('legend', {}, t('View {n}', { n: i + 1 })),
      h('label', {}, t('Label'), field({ 'data-key': 'view-title', name: 'view-title', placeholder: nameOf(v) }, v.title ?? '', (title) => setView(i, { title: title || null }))),
      h('label', {}, t('Scale'), choice({ 'data-key': 'view-scale', name: 'view-scale' }, SCALES.map((n) => [String(n), `1:${n}`]), String(v.scale), (s) => setView(i, { scale: Number(s) }))),
      h('label', {}, t('From the left, mm'), field({ 'data-key': 'view-x', name: 'view-x', type: 'number', step: '1' }, String(Math.round(at[0]!)), (x) => x !== '' && move(i, [Number(x), at[1]!]))),
      h('label', {}, t('From the top, mm'), field({ 'data-key': 'view-y', name: 'view-y', type: 'number', step: '1' }, String(Math.round(at[1]!)), (y) => y !== '' && move(i, [at[0]!, Number(y)]))),
    ];
    if (v.view === 'facade') {
      const loose = looseChoice(house, !!v.loose, 'sl-check');
      loose.box.dataset.key = 'view-loose';
      loose.box.onchange = () => setView(i, { loose: loose.box.checked || null });
      loose.show(true);
      parts.push(loose.row);
    }
    if (v.view === 'plan') {
      const preset = (v.preset && v.preset in PRESETS ? v.preset : 'drawing') as PresetName;
      let layers: DrawingLayer[] | undefined;
      try { if (v.layers) layers = overrideLayers(PRESETS[preset].layers, v.layers); } catch { /* a bad list: the preset's own */ }
      const picker = presetPicker({ preset, layers, hidden: HIDDEN, fold: true, onChange: () => {
        const next = picker.preset as PresetName;
        setView(i, { preset: next === 'drawing' ? null : next, layers: layerSpec(next, picker.layers(), HIDDEN) ?? null });
      } });
      for (const box of picker.el.querySelectorAll<HTMLElement>('input')) box.dataset.key = `layer-${box.dataset.layer}`;
      picker.el.querySelector('select')!.dataset.key = 'view-preset';
      const fold = picker.el.querySelector('details')!;
      fold.open = layersOpen;
      // on the click, not the later toggle event: an edit may rebuild the panel before that arrives
      fold.querySelector('summary')!.onclick = () => { layersOpen = !fold.open; };
      parts.push(picker.el);
    }
    parts.push(button(t('Remove view'), { 'data-key': 'remove-view' }, () => { selected = Math.max(0, i - 1); run([{ op: 'sheet.view.delete', sheet: sheetId, index: i } as EditCommand]); }));
    return h('fieldset', { class: 'sl-view-editor' }, ...parts);
  }

  function addPanel(): HTMLElement {
    const options: Record<Kind, [string, string][]> = {
      plan: [...house.floors.map((f): [string, string] => [f.id, f.name || f.id]), ...(ed.raw.site ? [['site', t('Site plan')] as [string, string]] : [])],
      section: (house.sections ?? []).map((s) => [s.id, t('Section {name}', { name: s.name })]),
      facade: facadeNames(house, planned),
      elevation: wallList().map((w, i) => [String(i), w.label]),
    };
    if (!options[add.kind].length) add.kind = 'plan';
    if (!options[add.kind].some(([v]) => v === add.which)) add.which = options[add.kind][0]?.[0] ?? '';
    const kinds = (Object.keys(KINDS) as Kind[]).filter((k) => options[k].length).map((k): [string, string] => [k, t(KINDS[k])]);
    return h('fieldset', { class: 'sl-add' }, h('legend', {}, t('Add a view')),
      h('label', {}, t('Kind'), choice({ 'data-key': 'add-kind', name: 'add-kind' }, kinds, add.kind, (k) => { add.kind = k as Kind; add.which = ''; render(); })),
      h('label', {}, t('Of'), choice({ 'data-key': 'add-which', name: 'add-which' }, options[add.kind], add.which, (w) => { add.which = w; })),
      h('label', {}, t('Scale'), choice({ 'data-key': 'add-scale', name: 'add-scale' }, SCALES.map((n) => [String(n), `1:${n}`]), add.scale, (s) => { add.scale = s; })),
      button(t('Add view'), { 'data-key': 'add-view' }, addView),
      ...(house.sections?.length ? [] : [h('p', { class: 'sl-hint' }, t('Draw a section line in the plan to add a section.'))]));
  }

  function drawSide(spec: SheetSpec | undefined): void {
    if (!spec) { side.replaceChildren(); return; }
    const rows = spec.views.map((v, i) => h('li', {}, button(`${i + 1}. ${nameOf(v)} · 1:${v.scale}`, { 'data-view-row': String(i), 'data-key': `row-${i}`, 'aria-pressed': String(i === selected) }, () => { selected = i; render(); })));
    side.replaceChildren(
      h('fieldset', {}, h('legend', {}, t('Sheet')),
        h('label', {}, t('Number'), field({ 'data-key': 'number', name: 'number' }, spec.number, (n) => n ? setSheet({ number: n }) : render())),
        h('label', {}, t('Name'), field({ 'data-key': 'title', name: 'sheet-title' }, spec.title ?? '', (title) => setSheet({ title: title || null }))),
        h('label', {}, t('Paper'), choice({ 'data-key': 'size', name: 'size' }, ['A4', 'A3', 'A2', 'A1'].map((v) => [v, v]), spec.size, (size) => setSheet({ size }))),
        h('label', {}, t('Orientation'), choice({ 'data-key': 'orientation', name: 'orientation' }, [['landscape', t('Landscape')], ['portrait', t('Portrait')]], spec.orientation, (orientation) => setSheet({ orientation }))),
        button(t('Delete sheet'), { 'data-key': 'delete-sheet' }, () => { const id = sheetId; sheetId = ''; selected = 0; run([{ op: 'sheet.delete', id } as EditCommand], t('Sheet deleted. Undo brings it back.')); })),
      h('h3', {}, t('Views')), ...(rows.length ? [h('ol', { class: 'sl-rows' }, ...rows)] : [h('p', {}, t('No views yet. Add one below.'))]),
      ...(spec.views[selected] ? [viewEditor(spec, selected)] : []),
      addPanel());
  }

  /** The model files of what stands outside, for the facades (#907): read anew when those things change, then drawn. */
  let models: FacadeModels | undefined, modelsFor = '', reading: Promise<void> = Promise.resolve();
  const files = facadeFiles(ed.source);
  function readModels(): void {
    const sides = specs().flatMap((s) => s.views.filter((v) => v.view === 'facade')), loose = sides.some((v) => v.loose);
    if (!sides.length) return;
    const key = JSON.stringify([loose, house.site.outdoor, house.floors.map((f) => [f.furniture, f.devices]), house.models, house.defaults]);
    if (key === modelsFor) return;
    modelsFor = key;
    reading = files(house, loose).then((m) => { if (key === modelsFor) { models = m; render(); } });
  }

  function render(): void {
    if (!dialog.isConnected || !ed.doc) return;
    const key = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-key]')?.dataset.key;
    const inside = dialog.contains(document.activeElement);
    const scroll = side.scrollTop;
    try {
      house = ed.doc.house({ dir: '.' });
      if (!sheet()) { sheetId = specs()[0]?.id ?? ''; selected = 0; }
      const spec = sheet();
      selected = Math.max(0, Math.min(selected, (spec?.views.length ?? 1) - 1));
      if (hasElevation()) wallList();
      if (words().language === 'sv') swedishComing(dialog, render);      // names of things in it (#910)
      readModels();
      composed = spec ? composeSheet(house, ed.raw, spec, { check, planned, models, ...words() }) : null;
      drawHead();
      drawList();
      drawStage(spec);
      drawSide(spec);
    } catch (e) {
      drawHead();
      stage.replaceChildren(h('p', { role: 'alert' }, t('The sheet cannot be drawn: {n}', { n: (e as Error).message })));
    }
    side.scrollTop = scroll;
    // the parts are rebuilt: the focus stays on the same control
    if (inside && key) (dialog.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? dialog.querySelector<HTMLElement>('[data-key="close"]'))?.focus({ preventScroll: true });
  }

  const changed = (what: string) => { if (what === 'doc') render(); };
  dialog.onkeydown = (ev) => {
    ev.stopPropagation();
    const typing = ev.target instanceof HTMLInputElement && ev.target.type !== 'checkbox';
    if (typing || !(ev.ctrlKey || ev.metaKey)) return;
    const k = ev.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    ev.preventDefault();
    said = '';
    if (k === 'y' || ev.shiftKey) ed.redo(); else ed.undo();
  };
  dialog.onclose = () => { ed.off(changed); if (url) URL.revokeObjectURL(url); dialog.remove(); };
  document.body.append(dialog);
  ed.on(changed);
  dialog.showModal();
  render();
}
