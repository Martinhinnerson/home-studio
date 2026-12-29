// A saved view's reference photo (#934): giving a view one, and the photo over the model from that camera, wiped with
// one slider. The photo is a file beside the house, put there as an underlay's picture is (house-files.ts). It never
// goes into the drawing itself: a picture, a film or a problem report made meanwhile is without it.
import type { SavedView } from '../viewer/contract.ts';
import { viewPhotos } from '../core/view-photo.ts';
import { applyCommands } from './commands.ts';
import type { Editor } from './editor.ts';
import { freePath, keep } from './house-files.ts';
import { inHomeAssistant, mayAddFiles } from './hosted.ts';
import { LOOK } from './look.ts';
import { heldMessage, imageKind } from './underlay-files.ts';
import type { Viewport } from './viewport.ts';
import { standAt } from './views-camera.ts';
import { t } from './i18n.ts';

interface Host { ed: Editor; vp: Viewport }
type Show = (v: SavedView, animate?: boolean) => void;

const photoFor = (ed: Editor, id: string): string | undefined => viewPhotos(ed.raw).get(id);

/** The row menu's buttons for the photo: none for a plan view, and in Home Assistant none, where photos are never sent. */
export function photoActions(host: Host, v: SavedView, name: string, show: Show, close: () => void): HTMLElement[] {
  const { ed } = host, path = photoFor(ed, v.id);
  if (v.camera.ortho !== undefined || (!path && inHomeAssistant())) return [];
  const button = (id: string, label: string, text: string, run: () => void) => {
    const b = document.createElement('button');
    b.type = 'button'; b.id = id; b.textContent = text;
    b.setAttribute('aria-label', label);
    b.onclick = run;
    return b;
  };
  const set = (photo: string | null) => ed.edit((d) => { applyCommands(d, [{ op: 'view.set', view: v.id, photo }]); });
  const pick = () => pickPhoto((file) => void addPhoto(ed, v.id, name, file, set));
  if (!path) return [button(`vw-photo-${v.id}`, t('Add a photo taken from {name}', { name }), t('Add photo…'), pick)];
  return [
    button(`vw-compare-${v.id}`, t('Compare {name} with its photo', { name }), t('Compare with photo'), () => { close(); void compare(host, v, name, show); }),
    ...(inHomeAssistant() ? [] : [button(`vw-photo-${v.id}`, t('Another photo for {name}', { name }), t('Change photo…'), pick)]),
    button(`vw-photo-off-${v.id}`, t('Remove the photo from {name}', { name }), t('Remove photo'), () => { if (set(null)) ed.toast(t('The photo is no longer with this view. The file is still beside the house.')); }),
  ];
}

/** Asked for from outside the panel: a view shown at once (`preview --compare`), and a comparison (Search). */
export function listenViews(host: Host, views: () => SavedView[], nameOf: (v: SavedView) => string, show: Show, close: () => void): void {
  const on = (name: string, run: (v: SavedView) => void) => document.addEventListener(name, (e) => { const v = views().find((x) => x.id === (e as CustomEvent).detail); if (v) run(v); });
  on('saved-view-show', (v) => { show(v, false); if (v.camera.ortho === undefined) standAt(host.vp, v.camera); });
  on('saved-view-compare', (v) => { close(); void compare(host, v, nameOf(v), show); });
}
/** Where the comparison starts from Search: the one view with a photo, else none (the panel is opened to choose, or to add one). */
export function onlyView(ed: Editor): string | null { const ids = [...viewPhotos(ed.raw).keys()]; return ids.length === 1 ? ids[0]! : null; }

function pickPhoto(then: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
  input.onchange = () => { const f = input.files?.[0]; if (f) then(f); };
  void mayAddFiles().then((yes) => { if (yes) input.click(); });
}

async function addPhoto(ed: Editor, id: string, name: string, file: File, set: (path: string) => boolean): Promise<void> {
  const source = ed.source;
  if (!source || !ed.doc || ed.lookOnly()) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer()), kind = imageKind(bytes);
    if (!kind) return ed.toast(t('Choose a JPEG, PNG or WebP picture.'));
    // in views/, of which an archive for someone else never takes a picture (archive-share.ts), also when no view names it any more
    const { path, existing } = await freePath(source, 'views', file.name, kind, 'photo', bytes);
    const stored = existing ? { path, written: !source.held?.[path] } : await keep(source, path, bytes, file.name);
    if (source !== ed.source || !set(stored.path)) return;      // another house was opened meanwhile
    document.getElementById(`vw-compare-${id}`)?.focus();
    if (stored.written) return ed.toast(t('Photo added to {name}. It stays with the house here, and is never shared or published.', { name }));
    await ed.drafts.flush();
    ed.toast(heldMessage('picture', ed.drafts.keeps(stored.path)));
  } catch (e) { ed.toast((e as Error).message || t('Could not read that image.')); }
}

let leave: (() => void) | null = null;

/** The photo over the model, seen from the view: the slider wipes from one to the other. Escape, ×, or a press elsewhere closes it. */
export async function compare(host: Host, v: SavedView, name: string, show: Show): Promise<void> {
  const { ed, vp } = host, path = photoFor(ed, v.id), source = ed.source;
  leave?.();
  if (!path || !source) return;
  const img = document.createElement('img');
  let url = '';
  try {
    const bytes = await source.readFile(path), kind = imageKind(bytes);
    if (!kind) throw new Error('not a picture');
    url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: `image/${kind === 'jpg' ? 'jpeg' : kind}` }));
    img.src = url;
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    if (source === ed.source) { show(v, false); ed.toast(t('The photo {path} is missing or cannot be read. Put it back beside the house, or choose another.', { path })); }
    return;
  }
  if (source !== ed.source) return URL.revokeObjectURL(url);
  show(v, false);

  const root = document.createElement('div'), box = document.createElement('div'), bar = document.createElement('div');
  root.id = 'view-compare';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', t('{name}: photo and model', { name }));
  box.className = 'compare-box';
  bar.className = 'compare-bar';
  img.alt = t('The photo');
  img.draggable = false;
  const slider = document.createElement('input'), end = document.createElement('button'), left = document.createElement('span'), right = document.createElement('span');
  slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = '50';
  slider.setAttribute('aria-label', t('How much of the photo is shown'));
  left.textContent = t('Photo'); right.textContent = t('Model');      // the sides they are on
  end.type = 'button'; end.textContent = '×'; end.title = t('Close (Esc)');
  end.setAttribute('aria-label', t('Close the comparison'));
  bar.append(left, slider, right, end);
  box.append(img);
  root.append(box, bar);
  const wipe = () => { box.style.setProperty('--photo', `${slider.value}%`); slider.setAttribute('aria-valuetext', t('{n} % photo', { n: slider.value })); };
  slider.oninput = wipe;
  // dragging on the picture moves the edge too
  const drag = (e: PointerEvent) => { const r = box.getBoundingClientRect(); slider.value = String(Math.round(((e.clientX - r.left) / r.width) * 100)); wipe(); };
  box.onpointerdown = (e) => { e.preventDefault(); box.setPointerCapture(e.pointerId); drag(e); slider.focus(); };
  box.onpointermove = (e) => { if (box.hasPointerCapture(e.pointerId)) drag(e); };

  /** The photo as large as the view has room for, and the lens so wide that its height is what the saved camera shows. */
  const fit = () => {
    const W = vp.el.clientWidth || 1, H = vp.el.clientHeight || 1, h = Math.min(H, (W * img.naturalHeight) / img.naturalWidth);
    box.style.height = `${h}px`;
    box.style.width = `${(h * img.naturalWidth) / img.naturalHeight}px`;
    vp.persp.fov = (Math.atan(Math.tan(((v.camera.fov ?? LOOK.fov) * Math.PI) / 360) * (H / h)) * 360) / Math.PI;
    vp.persp.updateProjectionMatrix();
    standAt(vp, v.camera);
  };
  const sizes = new ResizeObserver(fit);
  const back = document.activeElement as HTMLElement | null;
  const close = () => {
    if (leave !== close) return;
    leave = null;
    sizes.disconnect(); ed.off(changed); root.remove();
    URL.revokeObjectURL(url);
    document.removeEventListener('keydown', key, true);
    document.removeEventListener('pointerdown', away, true);
    if (source === ed.source && vp.mode === 'floor') show(v, false);      // the view's own lens again
    const to = back?.isConnected && back !== document.body && back.getClientRects().length ? back : document.getElementById('views-button');
    (to?.getClientRects().length ? to : document.getElementById('show-button'))?.focus();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close(); }
    if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); return (document.activeElement === slider ? end : slider).focus(); }
    if (e.key === 'Control' || e.key === 'Meta') return;
    if (e.ctrlKey || e.metaKey) {           // Search, undo, save: as if pressed on the drawing, for the slider is a field
      e.stopPropagation();
      close();
      if (!document.body.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true }))) e.preventDefault();
      return;
    }
    e.stopPropagation();                    // the editor's one-letter keys would move the camera
  };
  const away = (e: PointerEvent) => { if (!root.contains(e.target as Node)) close(); };
  const changed = (what: string) => { if (what === 'doc' && (source !== ed.source || photoFor(ed, v.id) !== path)) close(); };
  ed.on(changed);
  leave = close;
  end.onclick = close;
  document.addEventListener('keydown', key, true);
  document.addEventListener('pointerdown', away, true);
  vp.el.append(root);
  wipe(); fit();
  sizes.observe(vp.el);
  slider.focus();
}
