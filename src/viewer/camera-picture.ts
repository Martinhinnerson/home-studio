// The still in a camera's box (1.20, #969): when it is asked for, and how the dashboard card gets it. No DOM and no
// three.js. The viewer never makes a request of its own: a host gives MountOptions.pictures, and without it there are
// no pictures. A still lives in memory while its box is open; nothing is stored or logged.
import { isCameraId, readPicture, STILL_EVERY } from '../core/still.ts';
import type { CameraPictures } from './contract.ts';

export interface LoopTimers { set(f: () => void, ms: number): unknown; clear(h: unknown): void; now(): number }
const real: LoopTimers = { set: (f, ms) => setTimeout(f, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => Date.now() };

/** Asks for a still at once and then `every` ms after the one before was asked for, never two at a time, until stop().
 *  One without an answer by then is given up. An answer that comes after stop() is dropped. */
export class StillLoop {
  private ctl: AbortController | null = null;
  private timer: unknown = null;
  private on = false;

  constructor(private o: { ask(signal: AbortSignal): Promise<Blob | null>; show(picture: Blob | null): void;
    /** checked before each request: false ends the loop (the page is hidden, the view is gone) */
    may?(): boolean; every?: number; timers?: LoopTimers }) {}

  get running(): boolean { return this.on; }

  start(): void { if (!this.on) { this.on = true; void this.go(); } }

  stop(): void {
    this.on = false;
    if (this.timer !== null) this.t.clear(this.timer);
    this.timer = null;
    this.ctl?.abort();
    this.ctl = null;
  }

  private get t(): LoopTimers { return this.o.timers ?? real; }

  private async go(): Promise<void> {
    this.timer = null;
    if (!this.on) return;
    if (this.o.may && !this.o.may()) return this.stop();
    const ctl = (this.ctl = new AbortController()), every = this.o.every ?? STILL_EVERY, at = this.t.now();
    let picture: Blob | null = null;
    const giveUp = this.t.set(() => ctl.abort(), every);
    try { picture = await this.o.ask(ctl.signal); } catch { /* no picture: the box says so */ }
    this.t.clear(giveUp);
    if (!this.on || this.ctl !== ctl) return;
    this.o.show(ctl.signal.aborted ? null : picture);
    this.timer = this.t.set(() => void this.go(), Math.max(0, at + every - this.t.now()));
  }
}

type Hass = { states?: Record<string, { state?: string; attributes?: Record<string, unknown> } | undefined>; hassUrl?: (path?: string) => string } | null | undefined;

/** Where a camera's still is: the entity's own `entity_picture`, only on Home Assistant's own origin. null: none. */
export function pictureAddress(hass: Hass, entityId: string, page: string): string | null {
  if (!isCameraId(entityId)) return null;
  const s = hass?.states?.[entityId], pic = s?.attributes?.entity_picture;
  if (!s || s.state === 'unavailable' || typeof pic !== 'string' || !pic) return null;
  try {
    const home = new URL(hass!.hassUrl ? hass!.hassUrl('/') : '/', page), u = new URL(pic, home);
    return u.origin === home.origin && /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

/** Pictures for a page inside Home Assistant (the dashboard card, Studio's panel), from the states it already has. */
export function hassPictures(hass: () => Hass, o: { fetch?: typeof fetch; page?: () => string } = {}): CameraPictures {
  return {
    async still(entityId, signal) {
      const url = pictureAddress(hass(), entityId, o.page ? o.page() : location.href);
      if (!url) return null;
      const r = await (o.fetch ?? fetch)(url, { signal, cache: 'no-store', credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer' });
      if (!r.ok) return null;
      const { type, bytes } = await readPicture(r);
      return new Blob([bytes], { type });
    },
  };
}
