// Houses to try side by side as pictures (#748): the same camera for each, only the house on the spot differs; sizes
// and limits below. The pictures are taken from the view itself, by showing each choice in turn, and everything is
// put back as it was. Nothing is written.
import * as THREE from 'three';
import { altTitle } from './alternatives-logic.ts';
import type { AltEntry } from './alternatives-store.ts';
import { designsKept, readDesigns, showDesign, shownFiles } from './designs-view.ts';
import type { Editor } from './editor.ts';
import { houseBox, housesHost } from './houses-panel.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';
import { houseFigures, triedLimits } from './tryout-figures.ts';
import type { Spot } from './tryout-panel.ts';

interface One { spot: string; entry: AltEntry; picture: string; figures: HTMLElement | null; limits: HTMLElement | null }
const MOST = 4;

export function openCompare(ed: Editor, spots: Spot[]): void {
  const all = spots.flatMap((s) => s.choices.map((entry) => ({ spot: s.name, entry })));
  const boxes = all.map((x, i) => {
    const c = h('input', { type: 'checkbox', 'data-compare': x.entry.file }) as HTMLInputElement;
    c.checked = i < 2;
    c.onchange = () => sync();
    return c;
  });
  const chosen = () => all.filter((_, i) => boxes[i]!.checked);
  const go = h('button', { type: 'button', class: 'primary', 'data-act': 'take' }, t('Show the pictures')) as HTMLButtonElement;
  const cancel = h('button', { type: 'button' }, t('Cancel')) as HTMLButtonElement;
  const sync = () => { const n = chosen().length; go.disabled = n < 2 || n > MOST; };
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog', 'aria-labelledby': 'try-compare-title' },
    h('h3', { id: 'try-compare-title' }, t('Compare as pictures')), h('p', {}, t('Choose two to four. The pictures are taken from the same place.')),
    ...all.map((x, i) => h('label', { class: 'check-row' }, boxes[i]!, `${x.spot}: ${altTitle(x.entry.alt)}`)),
    h('div', { class: 'actions' }, cancel, go)) as HTMLDialogElement;
  cancel.onclick = () => dialog.close();
  go.onclick = () => { const want = chosen(); dialog.close(); void take(ed, want); };
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  sync();
  document.body.append(dialog);
  dialog.showModal();
}

/** Until the model on screen is the house as it is now, and drawn. */
async function drawn(ed: Editor): Promise<void> {
  const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
  const end = Date.now() + 30000;
  while (!ed.ready && !ed.error && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  ed.vp.requestRender();
  await frame();
  await frame();
}

async function take(ed: Editor, want: { spot: string; entry: AltEntry }[]): Promise<void> {
  const host = housesHost(), vp = ed.vp;
  if (!host) return;
  await designsKept();
  if (!await readDesigns(ed)) return;
  const before = shownFiles(ed), mode = vp.mode, wasSite = vp.site, inside = vp.floors[vp.floor]?.building ?? null;
  const wait = h('dialog', { class: 'sheet-dialog ask-dialog', 'data-try-taking': '' }, h('p', { role: 'status' }, t('Taking the pictures…'))) as HTMLDialogElement;
  wait.addEventListener('cancel', (e) => e.preventDefault());
  host.setSite();
  host.setView('floor');
  document.body.append(wait);
  wait.showModal();
  const kept = vp.keepCamera(), compared = new Set(want.map((w) => w.spot));
  const made: One[] = [];
  vp.drawInFull(true);      // pictures, whatever Detail the person edits with (#837)
  try {
    // where they all stand: one box round every one of them, so that the camera is the same for all
    const box = new THREE.Box3();
    for (const w of want) {
      await showOnly(ed, before, compared, w);
      const house = docHouse(ed), b = house && houseBox(house, w.spot);
      if (b) { box.expandByPoint(new THREE.Vector3(...b[0] as [number, number, number])); box.expandByPoint(new THREE.Vector3(...b[1] as [number, number, number])); }
    }
    let first = true;
    for (const w of want) {
      await showOnly(ed, before, compared, w);
      if (first && !box.isEmpty()) vp.focusBox([box.min.x - 4, box.min.y - 4, box.min.z], [box.max.x + 4, box.max.y + 4, box.max.z]);
      first = false;
      await drawn(ed);
      const house = docHouse(ed);
      made.push({ spot: w.spot, entry: w.entry, picture: vp.renderer.domElement.toDataURL('image/jpeg', 0.85),
        figures: house && houseFigures(house, w.spot), limits: house && triedLimits(house, [...compared].filter((s) => house.floors.some((f) => f.building === s)), w.spot) });
    }
  } finally {
    for (const spot of compared) await showDesign(ed, spot, before[spot] ?? null);
    vp.drawInFull(false);
    vp.restoreCamera(kept);
    host.setView(mode);
    if (!wasSite) ed.openBuilding(inside);
    wait.close();
    wait.remove();
    host.redraw();
  }
  if (made.length) show(made);
}

/** The house with this choice on its spot, nothing on the other compared spots, the rest as shown. */
async function showOnly(ed: Editor, before: Record<string, string>, compared: Set<string>, w: { spot: string; entry: AltEntry }): Promise<void> {
  for (const spot of compared) if (spot !== w.spot && shownFiles(ed)[spot]) await showDesign(ed, spot, null);
  if (shownFiles(ed)[w.spot] !== w.entry.file) await showDesign(ed, w.spot, w.entry.file);
}

function show(made: One[]): void {
  const close = h('button', { type: 'button', class: 'primary' }, t('Close')) as HTMLButtonElement;
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog try-compare', 'aria-labelledby': 'try-pictures-title' },
    h('h3', { id: 'try-pictures-title' }, t('Side by side')),
    h('div', { class: 'try-pictures' }, ...made.map((m) => h('figure', { 'data-picture': m.entry.file },
      h('img', { src: m.picture, alt: t('{name} at {spot}', { name: altTitle(m.entry.alt), spot: m.spot }) }),
      h('figcaption', {}, h('strong', {}, altTitle(m.entry.alt)), ' ', h('small', {}, m.spot)),
      ...(m.figures ? [h('div', { class: 'design-figures' }, m.figures, ...(m.limits ? [m.limits] : []))] : [])))),
    h('div', { class: 'actions' }, close)) as HTMLDialogElement;
  close.onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
