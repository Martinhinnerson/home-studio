// Room photos for the chat (#403): pick up to LIMITS.photos pictures, say which room they show and what is known of
// its size, and send them with the next message. Each picture is drawn onto a canvas and saved again as a JPEG, so what
// leaves the page has no camera, time or location data and no file name; it stays in this page's memory until sent or
// removed. The server checks the bytes again (src/agent/photos.ts).
import { LIMITS, type KnownSizes, type PhotoSet } from '../agent/protocol.ts';
import { icon } from './icons.ts';

export interface Encoded { data: string; bytes: number; url: string; width: number; height: number }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
export const kb = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

/** A picture, turned upright, at most LIMITS.photoSide on its longer side, as a fresh JPEG within LIMITS.photoBytes. */
export async function reencode(file: Blob): Promise<Encoded> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    let side = Math.min(LIMITS.photoSide, Math.max(bmp.width, bmp.height));
    for (let tries = 0; tries < 6; tries++) {
      const k = side / Math.max(bmp.width, bmp.height);
      const canvas = el('canvas');
      canvas.width = Math.max(1, Math.round(bmp.width * k));
      canvas.height = Math.max(1, Math.round(bmp.height * k));
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', tries < 3 ? 0.85 - tries * 0.12 : 0.6));
      if (!blob) throw new Error('the browser could not save it as a JPEG');
      if (blob.size <= LIMITS.photoBytes) {
        const url = await new Promise<string>((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = () => fail(r.error); r.readAsDataURL(blob); });
        return { data: url.slice(url.indexOf(',') + 1), bytes: blob.size, url, width: canvas.width, height: canvas.height };
      }
      if (tries >= 2) side = Math.round(side * 0.75);
    }
    throw new Error('it stays too large after shrinking');
  } finally { bmp.close(); }
}

export interface PhotoTray {
  /** the attach button, for the form's action row */
  button: HTMLButtonElement;
  /** thumbnails, the room and the known sizes; hidden while there are no photos */
  element: HTMLElement;
  count(): number;
  /** for the "Sends …" line, or '' without photos */
  summary(): string;
  /** the photos to send (and their pictures for the message bubble); the tray is emptied */
  take(): { set: PhotoSet; urls: string[] } | null;
  /** puts the photos last taken back, after a message that was not answered */
  restore(): void;
  clear(): void;
  /** the rooms of the current floor, for "Room" */
  rooms(list: { key: string; name: string }[]): void;
  /** offered at all (the provider can look at photos) */
  offer(on: boolean): void;
}

export function photoTray(changed: () => void, say: (text: string) => void): PhotoTray {
  let photos: Encoded[] = [], taken: Encoded[] = [];
  let busy = 0;
  const file = el('input', { type: 'file', accept: 'image/*', multiple: '', hidden: '', 'aria-hidden': 'true', tabindex: '-1' });
  const button = el('button', { type: 'button', class: 'chat-attach', title: `Add up to ${LIMITS.photos} photos of a room for the agent to plan from` }, icon('camera'), el('span', {}, 'Photos'));
  const strip = el('div', { class: 'chat-thumbs', role: 'list', 'aria-label': 'Photos sent with the message' });
  const room = el('select', { 'aria-label': 'Room the photos show' });
  const num = (title: string) => el('input', { type: 'number', min: '0.3', max: '50', step: '0.01', inputmode: 'decimal', placeholder: 'm', title });
  const width = num('Room width in metres, if you know it'), depth = num('Room depth in metres, if you know it'), height = num('Ceiling height in metres, if you know it');
  const field = (name: string, input: HTMLInputElement) => el('label', { class: 'chat-size' }, el('span', {}, name), input);
  const sizes = el('div', { class: 'chat-known' }, room, field('Width', width), field('Depth', depth), field('Ceiling', height));
  const element = el('div', { class: 'chat-photos', hidden: '' }, strip, sizes, el('p', { class: 'chat-photo-note' },
    'New furniture, doors and windows come back as a proposal, each size marked guessed. Known sizes help most.'));
  for (const i of [room, width, depth, height]) i.addEventListener('change', changed);

  function render(): void {
    element.hidden = !photos.length && !busy;
    button.classList.toggle('on', photos.length > 0);
    button.lastElementChild!.textContent = photos.length ? `Photos ${photos.length}/${LIMITS.photos}` : 'Photos';
    strip.replaceChildren(...photos.map((p, i) => {
      const x = el('button', { type: 'button', 'aria-label': `Remove photo ${i + 1}`, title: 'Do not send this photo' }, '×');
      x.onclick = () => { photos.splice(i, 1); render(); changed(); button.focus(); };
      return el('span', { class: 'chat-thumb', role: 'listitem' }, el('img', { src: p.url, alt: `Photo ${i + 1}`, width: '56', height: '56' }), x);
    }), ...(busy ? [el('span', { class: 'chat-thumb busy', role: 'listitem', 'aria-label': 'Preparing a photo' })] : []));
  }

  async function add(files: File[]): Promise<void> {
    const room = LIMITS.photos - photos.length;
    if (files.length > room) say(`Only ${LIMITS.photos} photos go with a message; ${files.length - Math.max(0, room)} left out.`);
    for (const f of files.slice(0, Math.max(0, room))) {
      busy++; render();
      try {
        const p = await reencode(f);
        if (photos.reduce((n, q) => n + q.bytes, 0) + p.bytes > LIMITS.photosBytes) say(`A photo was left out: the photos may be ${kb(LIMITS.photosBytes)} in all.`);
        else if (photos.length < LIMITS.photos) photos.push(p);
      } catch (e) { say(`A photo could not be read (${(e as Error).message}).`); }
      finally { busy--; render(); changed(); }
    }
  }
  button.onclick = () => file.click();
  file.onchange = () => { const list = [...(file.files ?? [])]; file.value = ''; void add(list); };
  element.append(file);

  const known = (): KnownSizes => {
    const k: KnownSizes = {};
    for (const [key, i] of [['width', width], ['depth', depth], ['height', height]] as const) {
      const n = i.valueAsNumber;
      if (Number.isFinite(n) && n > 0.2 && n <= 50) k[key] = Math.round(n * 1000) / 1000;
    }
    return k;
  };

  return {
    button, element,
    count: () => photos.length,
    summary() {
      if (!photos.length) return '';
      const k = known(), sizes = Object.entries(k).map(([n, v]) => `${n === 'height' ? 'ceiling' : n} ${v} m`);
      const total = photos.reduce((n, p) => n + p.bytes, 0), big = Math.max(...photos.map((p) => Math.max(p.width, p.height)));
      return `${photos.length} photo${photos.length > 1 ? 's' : ''} (JPEG, ${big} px, ${kb(total)}; saved again here, so no camera or location data)`
        + (room.value ? `, the room ${room.selectedOptions[0]?.textContent ?? room.value}` : '')
        + (sizes.length ? `, the sizes you know (${sizes.join(', ')})` : '');
    },
    take() {
      if (!photos.length) return null;
      const k = known();
      const set: PhotoSet = { images: photos.map((p) => ({ type: 'image/jpeg', data: p.data })), ...(room.value ? { room: room.value } : {}), ...(Object.keys(k).length ? { known: k } : {}) };
      const urls = photos.map((p) => p.url);
      taken = photos;
      photos = [];
      render();
      changed();
      return { set, urls };
    },
    restore() { if (!photos.length && taken.length) { photos = taken; taken = []; render(); changed(); } },
    clear() { photos = []; width.value = depth.value = height.value = ''; render(); },
    rooms(list) {
      const was = room.value;
      room.replaceChildren(el('option', { value: '' }, 'Which room?'), ...list.map((r) => el('option', { value: r.key }, r.name)));
      room.value = list.some((r) => r.key === was) ? was : '';
    },
    offer(on) { button.hidden = !on; if (!on && photos.length) { photos = []; render(); } },
  };
}
