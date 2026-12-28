// "Send to the draft after each Save" (#816, docs/ha-connection.md): when. A choice of each house, off at first. A while after
// the last save the house is sent to Home Assistant's draft in the background: one at a time, and always the newest text, since
// the text is read when it is sent. Whether it may be sent at all is decided on the server (house-ha-api.ts, `waits`). What
// could not be sent waits for the next save; nothing is tried again by itself.
import type { Clock } from './auto-save.ts';

/** After the last save: saving automatically writes every few seconds. And between looks while something is under way. */
export const AFTER_MS = 25_000, WAIT_MS = 2000;

export interface AfterHost<H> {
  /** The person has chosen it for this house. */
  on(house: H): boolean;
  /** The dialog is open: what it shows must not change under the person. */
  busy(): boolean;
  send(house: H): Promise<void>;
  /** A send has ended, whatever came of it. */
  done(house: H): void;
}

export class AfterSave<H> {
  private timer: unknown = null;
  private sending = false;
  constructor(private readonly h: AfterHost<H>, private readonly clock: Clock = { set: (run, ms) => setTimeout(run, ms), clear: (id) => clearTimeout(id) }) {}

  /** The house was written to its file. */
  saved(house: H): void { if (this.h.on(house)) this.arm(house, AFTER_MS); }
  /** Another house is open, or it was switched off: the file holds what was saved, and the mark says that it is newer. */
  drop(): void { if (this.timer !== null) this.clock.clear(this.timer); this.timer = null; }

  private arm(house: H, ms: number): void {
    this.drop();
    this.timer = this.clock.set(() => { this.timer = null; void this.due(house); }, ms);
  }
  private async due(house: H): Promise<void> {
    if (!this.h.on(house)) return;
    if (this.sending || this.h.busy()) return this.arm(house, WAIT_MS);
    this.sending = true;
    try { await this.h.send(house); } catch { /* the mark says how things stand */ }
    this.sending = false;
    this.h.done(house);
  }
}
