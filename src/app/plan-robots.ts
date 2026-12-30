// Robots on the editor's plan (#949): Show ▸ "Robots", there while the open house has a mower or a vacuum and a plan is
// on screen, off by default. The mower on the whole plot, a vacuum on its own floor. Without live data the robots are
// made up (sim-robots.ts) and the plan says so. View only: nothing goes to the house file, and drawings do not have it.
import { toOwn } from '../core/frame.ts';
import { robotPlanMarkup } from '../core/robot-plan.ts';
import type { RobotTrack } from '../core/robot-track.ts';
import type { House, P2 } from '../core/spec.ts';
import { followedRobots, startAlignRobot } from './align-robot-open.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { SimRobots, simRobots } from './sim-robots.ts';
import { studied } from './study-view.ts';

export class PlanRobots {
  on = false;
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly note = h('div', { id: 'plan-robots-note', hidden: '' });
  private readonly box = h('input', { type: 'checkbox', id: 'plan-robots-setting' }) as HTMLInputElement;
  private readonly align = h('button', { type: 'button', id: 'plan-robots-align', hidden: '' }, t('Line up the robot\'s map…')) as HTMLButtonElement;
  private readonly row = h('div', { class: 'row', hidden: '' }, h('label', { title: t('Where mowers and vacuums are, where they have driven and where they will drive') }, this.box, ' ', t('Robots')), this.align);
  private house: House | null = null;
  private has = false;
  private sim: SimRobots | null = null;
  private tracks: readonly RobotTrack[] = [];
  private markup = '';

  constructor(private readonly ed: Editor) {
    const { vp } = ed;
    this.svg.id = 'plan-robots';
    vp.renderer.domElement.after(this.svg);
    vp.el.append(this.note);
    document.querySelector('#show-list [data-show=walls-hidden]')?.after(this.row);
    this.align.onclick = () => startAlignRobot(ed);
    this.box.onchange = () => { this.on = this.box.checked; this.follow(); };
    ed.on((what) => { if (what !== 'status' && what !== 'selection') this.follow(); });
    const before = vp.onRender;
    vp.onRender = () => { before?.(); this.render(); };
  }

  /** The house now, and the made-up robots while they are to be seen. */
  private follow(): void {
    const house = studied(this.ed);
    if (house !== this.house) {
      this.house = house;
      this.has = !!house && simRobots(house).length > 0;
      this.sim?.stop();
      this.sim = null;
    }
    this.row.hidden = !this.has;
    this.align.hidden = !followedRobots(this.ed).length;
    if (this.on && this.has && house && !this.sim) {
      this.sim = new SimRobots(house, () => new Date(), (tracks) => { this.tracks = tracks ?? []; this.ed.vp.requestRender(); });
      for (const r of this.sim.rounds) r.drives = r.length > 1;    // asked for: they all drive
      this.sim.start();
    } else if ((!this.on || !this.has) && this.sim) { this.sim.stop(); this.sim = null; this.tracks = []; }
    this.ed.vp.requestRender();
  }

  private render(): void {
    const { vp } = this.ed, seen = this.on && !!this.sim && vp.mode === 'plan' && !vp.roof && !vp.filming && !document.getElementById('section-view');
    let markup = '';
    if (seen) {
      const floor = vp.site ? 'site' : vp.floors[vp.floor]?.id, z = vp.site ? 0 : vp.floors[vp.floor]?.z ?? 0;
      const project = (p: P2): P2 => { const [x, y] = toOwn(vp.placedAs, p), s = vp.toScreen([x, y, z]); return [s[0], s[1]]; };
      markup = robotPlanMarkup(this.tracks.filter((k) => k.frame === floor), project, Date.now(), t);
    }
    this.note.hidden = !markup;
    if (markup && !this.note.textContent) this.note.textContent = t('Made-up robots, to show what following them looks like');
    if (markup !== this.markup) this.svg.innerHTML = this.markup = markup;
  }
}
