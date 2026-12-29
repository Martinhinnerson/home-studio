// The "Export for other programs..." dialog (File menu, #716): a floor plan as DXF, or the model as GLB or IFC, written
// by the same code as the command line (src/export/). Made in the browser, so it needs no server and works online.
import { imperial } from '../core/display-units.ts';
import type { House } from '../core/spec.ts';
import { drawingDxf, facadeDxf } from '../export/dxf.ts';
import { usedAreas, usedEntities } from '../ha/match.ts';
import type { ReadFile } from '../io/contracts.ts';
import { dependencyPaths } from '../io/project-deps.ts';
import { shareReader } from '../share/reader.ts';
import { facadeFiles, library } from './facade-files.ts';
import { looseChoice } from './loose-choice.ts';
import { addFacades, checkPlanned, chosenFacade } from './facade-options.ts';
import { downloadBytes, type Source } from './files.ts';
import { isModelFile } from './home-logic.ts';
import { runModelFile, type ModelRun } from './model-export-run.ts';
import { h } from './panel.ts';
import { lang, msg, t } from './i18n.ts';
import { sheetLanguage } from './sheet-names.ts';
import { plannedChoice } from './planned-choice.ts';
import { forOthers } from '../core/house-parts.ts';

type Kind = 'dxf' | 'glb' | 'ifc';
const KINDS: [Kind, string, string][] = [
  ['dxf', msg('CAD drawing (DXF)'), msg('A floor plan or a facade in metres, for CAD programs, kitchen planners and electricians.')],
  ['glb', msg('3D model (GLB)'), msg('The whole house with its colours, for 3D programs and viewers, such as Blender.')],
  ['ifc', msg('Building model (IFC)'), msg('Walls, doors, windows and rooms as building parts, for an architect’s or builder’s program.')],
];
const MIME: Record<Kind, string> = { dxf: 'image/vnd.dxf', glb: 'model/gltf-binary', ifc: 'application/x-step' };
const KEY = 'home-studio.model-export';

/** What someone typed as a file name: only what file systems refuse is replaced, and the ending is the format's. */
export function exportFileName(name: string, kind: Kind): string {
  const base = name.replace(/\.(dxf|glb|ifc)\s*$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 100);
  return `${base || 'house'}.${kind}`;
}

/** True when the file of this kind can say what things are called in Home Assistant: entities in GLB and IFC, areas in IFC.
 *  It does only when asked to (#722). */
export function holdsHaNames(house: House, kind: Kind): boolean {
  if (kind === 'dxf') return false;
  const built = { floors: house.floors, site: house.site };
  return [...usedEntities(built).keys()].some((id) => !isModelFile(id)) || (kind === 'ifc' && usedAreas(built).size > 0);
}

/** `draft` gives the house on screen; it is asked again on every export. `shown` says what that is besides the house. */
export function modelExportDialog(draft: () => House, shown: { floor: string; alternative: string | null; designs: string }, done: (message: string) => void, source?: Source | null): void {
  let house: House;
  try { house = draft(); } catch (e) { done(t('Could not export: {n}', { n: (e as Error).message })); return; }
  let saved = '';
  try { saved = localStorage.getItem(KEY) ?? ''; } catch { /* private mode */ }
  const start = KINDS.some(([k]) => k === saved) ? saved : 'dxf';

  const radios = KINDS.map(([kind, label, use]) => {
    const box = h('input', { type: 'radio', name: 'kind', value: kind, 'aria-describedby': `model-export-${kind}` }) as HTMLInputElement;
    box.checked = kind === start;
    if (box.checked) box.setAttribute('autofocus', '');
    return { kind, box, row: h('label', { class: 'kind' }, box, h('span', {}, h('strong', {}, t(label)), h('small', { id: `model-export-${kind}` }, t(use)))) };
  });
  const kindNow = (): Kind => radios.find((r) => r.box.checked)?.kind ?? 'dxf';
  const plan = h('select', { name: 'plan' }, ...house.floors.map((f) => h('option', { value: f.id }, f.name || f.id)), h('option', { value: 'site' }, t('Site plan'))) as HTMLSelectElement;
  addFacades(plan, house);
  plan.value = shown.floor === 'site' || house.floors.some((f) => f.id === shown.floor) ? shown.floor : house.floors[0]?.id ?? 'site';
  const planRow = h('label', {}, t('Plan'), plan);
  const name = h('input', { type: 'text', name: 'file-name', maxlength: '100', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
  const ending = h('span', { class: 'ending' });
  // off each time: the file is for someone else (#722)
  const haBox = h('input', { type: 'checkbox', name: 'ha-names', 'aria-describedby': 'model-export-ha' }) as HTMLInputElement;
  const ha = h('div', { class: 'ha-names' }, h('label', {}, haBox, t('Include Home Assistant names')),
    h('p', { class: 'note', id: 'model-export-ha' }, t('Without them, the file does not say what things and rooms are called in Home Assistant. The names you have given stay.')));
  const loose = looseChoice(house, false);                     // off each time, as the choices beside it
  const planned = plannedChoice(house, 'model-export');      // off each time (#843)
  const status = h('div', { role: 'status' });
  const alert = h('p', { role: 'alert' });
  const cancel = h('button', { type: 'button' }, t('Cancel'));
  const go = h('button', { type: 'submit', class: 'on' }, t('Download')) as HTMLButtonElement;
  const what = shown.alternative ? t('The file shows the alternative “{name}” that you are looking at, not your own house.', { name: shown.alternative })
    : shown.designs ? t('The file shows the house with the designs on screen: {list}.', { list: shown.designs })
    : t('Made from the house as it is now, unsaved changes included.');
  const form = h('form', {},
    h('h2', { id: 'model-export-title' }, t('Export for other programs')),
    h('p', { class: 'what' }, what),
    h('fieldset', {}, h('legend', {}, t('What is it for?')), ...radios.map((r) => r.row)),
    planRow, loose.row, h('label', {}, t('File name'), h('span', { class: 'file-name' }, name, ending)), ha, planned.row,
    status, alert,
    h('div', { class: 'acts' }, cancel, go)) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog drawing-set-dialog model-export-dialog', 'aria-labelledby': 'model-export-title' }, form) as HTMLDialogElement;

  let typed = false, run: ModelRun | null = null;
  const show = () => {
    const kind = kindNow();
    planRow.hidden = kind !== 'dxf';
    loose.show(kind === 'dxf' && !!chosenFacade(house, plan.value));
    ha.hidden = !holdsHaNames(house, kind);
    ending.textContent = `.${kind}`;
    if (typed) return;
    const own = house.name || t('House');
    name.value = exportFileName(kind === 'dxf' ? `${own} - ${plan.selectedOptions[0]?.textContent ?? ''}` : own, kind).slice(0, -4);
  };
  name.oninput = () => { typed = true; };
  form.onchange = () => { alert.textContent = ''; show(); };
  show();

  const reader: ReadFile = shareReader(source?.readFile ?? (async (p) => { throw new Error(`no file ${p}`); }), library);
  /** The house's own model files that cannot be read: why a build failed. */
  const missing = async (): Promise<string[]> => {
    const out: string[] = [];
    for (const p of dependencyPaths({ floors: house.floors, site: house.site }).filter(isModelFile)) await reader(p).catch(() => { out.push(p); });
    return out;
  };
  const working = (on: boolean) => {
    for (const el of [go, name, plan, haBox, planned.box, loose.box, ...radios.map((r) => r.box)]) el.disabled = on;
    status.replaceChildren(...(on ? [h('p', {}, t('Making the file… A large house can take a while.')), h('progress', { 'aria-label': t('Making the file…') })] : []));
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (run) return;
    alert.textContent = '';
    const kind = kindNow();
    try { localStorage.setItem(KEY, kind); } catch { /* private mode */ }
    const file = exportFileName(name.value, kind);
    try {
      house = draft();
      if (kind === 'dxf') {
        const facade = chosenFacade(house, plan.value), o = { planned: planned.on(house), ...(imperial() ? { units: 'ft-in' as const } : {}) };
        if (facade) checkPlanned(house, facade.building, o.planned);
        const { dxf } = facade ? facadeDxf(house, facade.side, { ...o, building: facade.building, models: await facadeFiles(source)(house, loose.box.checked), loose: loose.box.checked, ...sheetLanguage(undefined, lang, lang) }) : drawingDxf(house, { ...o, floor: plan.value });
        downloadBytes(file, new TextEncoder().encode(dxf), MIME[kind]);
      } else {
        working(true);
        cancel.focus();
        run = runModelFile(forOthers(house, planned.on(house)), kind, reader, !ha.hidden && haBox.checked);
        const { bytes } = await run.done;
        downloadBytes(file, bytes, MIME[kind]);
      }
      run = null;
      dialog.close();
      done(t('Exported {name}', { name: file }));
    } catch (e) {
      const gone = kind === 'dxf' ? [] : await missing();
      run = null;
      working(false);
      alert.textContent = gone.length
        ? t('No file was made: these models of the house could not be read: {list}. Open the house’s folder and try again. A CAD drawing can be made without them.', { list: gone.join(', ') })
        : t('Could not export: {n}', { n: (e as Error).message });
      go.focus();
    }
  };
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (event) => event.stopPropagation();
  dialog.onclose = () => { run?.cancel(); dialog.remove(); };      // closed while working: nothing is saved
  document.body.append(dialog);
  dialog.showModal();
}
