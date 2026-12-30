// The way in to "Line up the robot's map" (#953): the tool itself (align-robot.ts) is fetched when somebody starts it,
// so that opening a house stays quick.
import { robotsOf } from '../core/robot-house.ts';
import type { RobotDevice, RobotDoubt } from '../core/robot-track.ts';
import type { AlignRobot, AlignRobotDeps } from './align-robot.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

const ways = new WeakMap<Editor, AlignRobotOpener>();
/** Start it from a button or from Search; `id`: the robot, else the first one. */
export function startAlignRobot(ed: Editor, id?: string): void { void ways.get(ed)?.start(id); }
/** The robots of the open house that say where they are. */
export function followedRobots(ed: Editor): RobotDevice[] {
  try { return ed.house ? robotsOf(ed.house) : []; } catch { return []; }
}

/** What Live heard last of robots whose map is in doubt (#957), until the robot's track or place in the house file changes. */
const heard = new WeakMap<Editor, Map<string, { doubt: RobotDoubt; of: string }>>();
const robotOf = (ed: Editor, id: string) => followedRobots(ed).find((r) => r.id === id);
const said = (r: RobotDevice) => JSON.stringify([r.track, r.at, r.floor]);
export function keepDoubts(ed: Editor, doubts: readonly { id: string; doubt: RobotDoubt }[]): void {
  heard.set(ed, new Map(doubts.flatMap(({ id, doubt }) => { const r = robotOf(ed, id); return r ? [[id, { doubt, of: said(r) }] as const] : []; })));
}
export function doubtHeard(ed: Editor, id: string): RobotDoubt | null {
  const h = heard.get(ed)?.get(id), r = h && robotOf(ed, id);
  return r && said(r) === h.of ? h.doubt : null;
}
/** The robot has a place in the house: its dock. */
export const robotAt = (ed: Editor, id: string): boolean => !!robotOf(ed, id)?.at;

export class AlignRobotOpener {
  private tool: Promise<AlignRobot> | null = null;
  private made: AlignRobot | null = null;
  constructor(private readonly deps: AlignRobotDeps) { ways.set(deps.ed, this); }
  async start(id?: string): Promise<void> {
    this.tool ??= import('./align-robot.ts').then((m) => (this.made = new m.AlignRobot(this.deps)));
    try { await (await this.tool).start(id); } catch (e) {
      if (this.made) throw e;
      this.tool = null;                                   // not fetched (no network): the next press tries again
      this.deps.ed.toast(t('This part could not be loaded. Reload the page.'));
    }
  }
  stop(): void { this.made?.stop(); }
  get state(): AlignRobot['state'] { return this.made?.state ?? null; }
}
