// The way in to "Line up the robot's map" (#953): the tool itself (align-robot.ts) is fetched when somebody starts it,
// so that opening a house stays quick.
import { robotsOf } from '../core/robot-house.ts';
import type { RobotDevice } from '../core/robot-track.ts';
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
