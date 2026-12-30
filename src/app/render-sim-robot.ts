// Live, simulated (#958): the box of a made-up robot and of a room, so that sending one can be tried without having any.
// The same box and the same question as for a real one (render-live-robot.ts); only the picture changes, nothing is sent.

import type { House } from '../core/spec.ts';
import { slug } from '../core/element-ids.ts';
import type { RobotPlan } from '../ha/robot-control.ts';
import type { EntityState } from '../viewer/contract.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';
import { refocus, RobotControls } from './render-live-robot.ts';
import type { SimRobots } from './sim-robots.ts';

export interface SimRobotHost { stage: HTMLElement; robots(): SimRobots | null; house(): House | null }

/** The robots by what a tap on them says; one with no entity by a name of its own. */
const nameOf = (r: { id: string; kind: string; entity?: string }) => r.entity ?? `${r.kind === 'mower' ? 'lawn_mower' : 'vacuum'}.${slug(r.id).replace(/-/g, '_')}`;

export class SimRobotBox {
  private readonly pop: HTMLElement;
  private readonly controls: RobotControls;
  private entity: string | null = null;
  private element: string | null = null;

  constructor(private o: SimRobotHost) {
    this.pop = h('div', { class: 'render-inspect', 'data-robot': 'sim', role: 'dialog', 'aria-label': t('Robots'), hidden: '' });
    o.stage.append(this.pop);
    const plan = () => this.plan();
    this.controls = new RobotControls({
      stage: o.stage, simulated: true, plan, state: (id) => this.state(id), epoch: () => '', may: () => 'yes', bound: () => true, dry: () => false,
      facts: async () => ({ cleanArea: true, mapped: Object.fromEntries(plan().robots.map((r) => [r.entity, plan().rooms.filter((q) => q.floor === r.floor).flatMap((q) => q.area ?? [])])) }),
      allow: async () => true, observing: () => [],
      send: async (a) => {
        const r = this.rounds().find((x) => nameOf(x.robot) === a.data.entity_id), areas = a.data.cleaning_area_id ?? [];
        const ok = !!r && !!o.robots()?.ask(r.robot.id, a.service, plan().rooms.filter((q) => q.area && areas.includes(q.area)).map((q) => q.key));
        return { outcome: ok ? 'done' : 'denied' };
      },
      redraw: () => this.draw(),
    });
  }
  private rounds() { return this.o.robots()?.rounds ?? []; }
  /** The house's robots and rooms. Every room can be cleaned: a made-up vacuum needs no area in Home Assistant. */
  private plan(): RobotPlan {
    const house = this.o.house();
    return { robots: this.rounds().map(({ robot: r }) => ({ entity: nameOf(r), name: r.name, floor: r.floor, where: house?.floors.find((f) => f.id === r.floor)?.name ?? null })),
      rooms: (house?.floors ?? []).flatMap((f) => f.rooms.map((q) => ({ floor: f.id, key: q.key, name: String(q.name ?? q.key), area: `${f.id}_${q.key}` }))) };
  }
  private state(id: string): EntityState | undefined {
    const r = this.rounds().find((x) => nameOf(x.robot) === id), now = new Date().toISOString();
    if (!r) return undefined;
    const a = r.now.activity;
    return { entity_id: id, state: a === 'working' ? (r.robot.kind === 'mower' ? 'mowing' : 'cleaning') : a, attributes: { friendly_name: r.robot.name, supported_features: r.robot.kind === 'mower' ? 7 : 8192 + 4 + 8 + 16 + 16384 }, last_changed: now, last_updated: now };
  }

  /** A tap in the picture: opens the box of a robot, or of a room when there is a vacuum; anything else closes it. */
  tapped(entity: string | null, element: string | null): void {
    const id = this.controls.isRobot(entity) ? entity : null;
    this.entity = id; this.element = id ? null : element;
    this.controls.opened(this.entity, this.element);
    this.draw();
  }
  private draw(): void {
    if (this.pop.contains(document.activeElement) && document.activeElement instanceof HTMLSelectElement) return;       // a list that is open
    const body = this.entity ? this.controls.robot(this.entity) : this.controls.room(this.element);
    if (!body.length) { this.pop.hidden = true; this.pop.replaceChildren(); return; }
    const p = this.plan(), title = this.entity ? p.robots.find((r) => r.entity === this.entity)?.name : p.rooms.find((r) => `floor:${r.floor}:${slug(r.key)}` === this.element)?.name;
    const x = h('button', { type: 'button', class: 'x', title: t('Close'), 'aria-label': t('Close'), 'data-robot': 'close' }, '✕');
    x.onclick = () => this.hide();
    const had = this.pop.contains(document.activeElement) ? document.activeElement : null, top = this.pop.scrollTop;
    this.pop.replaceChildren(h('header', {}, h('strong', {}, title ?? ''), x), ...body);
    this.pop.hidden = false; this.pop.scrollTop = top;
    refocus(this.pop, had);
  }
  /** The robots took a step: what the box says of one, and a question about it. */
  step(): void { this.controls.check(); const does = this.pop.querySelector('[data-robot=does]'); if (!this.pop.hidden && does && this.doing !== (this.doing = JSON.stringify(this.rounds().map((r) => r.now.activity)))) this.draw(); }
  private doing = '';
  /** Closes the box; false when there was none. */
  hide(): boolean { if (this.pop.hidden) return false; this.pop.hidden = true; this.pop.replaceChildren(); this.entity = this.element = null; return true; }
  close(): void { this.controls.close(); this.pop.remove(); }
}
