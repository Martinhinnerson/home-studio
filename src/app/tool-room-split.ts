// "Split room" (#421): from a selected room, click points of a line across it; when the line reaches from
// side to side the room is split (room.split, core/room-repair.ts), one undo step. No wall is drawn.
import { Tool } from './tool-base.ts';
import type { Editor } from './editor.ts';
import { polyline, DRAW } from './overlay.ts';
import { dist, type P } from './snap.ts';
import { lineSplit } from './room-choices.ts';
import { askSplit, closeRoomAsk, doSplit, selectRoomKey } from './room-ask.ts';
import { t } from './i18n.ts';

export class RoomSplitTool extends Tool {
  readonly name = 'room-split';
  readonly hint = t('Click where the dividing line starts and where it ends. Add more points for a bent line. Escape cancels.');
  private room = '';
  private title = '';
  private floor = 0;
  private pts: P[] = [];

  constructor(ed: Editor, private setTool: (name: string) => void) {
    super(ed);
    ed.on((what) => { if (this.room && (what === 'doc' || this.vp.floor !== this.floor)) { this.room = ''; this.setTool('select'); } });
  }

  get guidance() {
    return { step: this.pts.length ? t('Click where the line ends.') : t('Click where the line across {room} starts.', { room: this.title }), finish: false, cancel: true };
  }

  options(el: HTMLElement): void {
    el.append(Object.assign(document.createElement('span'), { textContent: t('Split {room}', { room: this.title }) }));   // Cancel is the step bar's
  }

  activate(): void {
    super.activate();
    closeRoomAsk();
    const s = this.ed.selection, room: any = s?.kind === 'room' ? this.ed.doc?.get(s.path) : null;
    this.room = room ? String(room.key) : '';
    this.title = room ? String(room.name ?? room.key) : '';
    this.floor = this.vp.floor;
    this.pts = [];
  }

  deactivate(): void {
    this.room = '';
    this.pts = [];
    super.deactivate();
  }

  private line(pts: P[]): void {
    this.ov.set('room-split', pts.length > 1 ? polyline(pts.map((p) => this.at3(p, 0.05)), DRAW) : null);
  }

  hover(ev: PointerEvent): void {
    this.ov.track(ev);
    const s = this.lock(this.snap(ev), ev, this.pts.at(-1), this.pts.at(-2));
    this.showSnap(s);
    if (s) this.line([...this.pts, s.p]);
  }

  click(ev: PointerEvent): void {
    const s = this.lock(this.snap(ev), ev, this.pts.at(-1), this.pts.at(-2));
    if (!s || !this.room || (this.pts.length && dist(this.pts.at(-1)!, s.p) < 0.02)) return;
    this.pts.push(s.p);
    this.line(this.pts);
    if (this.pts.length < 2) return;
    const found = lineSplit(this.ed.doc!, this.floorId, this.room, this.pts);
    if (!found) return this.ov.note(t('The line does not reach across the room yet.'), 'warning', 4000);
    const ed = this.ed, floor = this.floorId, key = this.room;
    const done = (said: string) => { selectRoomKey(ed, floor, key); ed.toast(said); };
    this.room = '';                       // the change below is this tool's own
    this.setTool('select');
    if (found.split.ambiguous) return askSplit(ed, found.plan, found.split, { amend: false, done, left: () => {} });
    const said = doSplit(ed, found.plan, found.split, false);
    if (said) done(said);
  }

  key(e: KeyboardEvent): boolean {
    if (e.key !== 'Escape') return false;
    this.setTool('select');
    return true;
  }
}
