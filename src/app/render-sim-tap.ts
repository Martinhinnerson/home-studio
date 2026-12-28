// Live, simulated (#836): a tap on a thing in the picture switches it, the way the house card in Home Assistant does.
// Lamps, switches and window coverings come through the viewer's actions (the card's own tap), answered here by the
// simulated states; TVs, speakers, fans, machines and contacts come from the viewer's 'select'. Nothing here talks to
// Home Assistant.

import type { Action, ActionAdapter, HouseViewer } from '../viewer/contract.ts';
import type { SimulatedStates } from './render-sim.ts';

/** `simulated`: the viewer's dry run does not hold these back, nothing is sent anywhere. */
export function simAdapter(sim: () => SimulatedStates | null, changed: () => void): ActionAdapter & { simulated: true } {
  return {
    simulated: true,
    allowed: ['toggle', 'turn_on', 'turn_off'].flatMap((service) => [{ domain: 'light', service }, { domain: 'switch', service }])
      .concat(['open_cover', 'close_cover', 'stop_cover'].map((service) => ({ domain: 'cover', service }))),
    async perform(a: Action) {
      const s = sim(), id = a.data.entity_id;
      if (!s?.state(id)) return 'denied';
      if (a.domain === 'cover') { if (a.service !== 'stop_cover') s.setCover(id, a.service === 'open_cover' ? 100 : 0); }
      else s.turn(id, a.service === 'toggle' ? !s.isOn(id) : a.service === 'turn_on');
      changed();
      return 'done';
    },
  };
}

/** A 'select' from the viewer. Returns true when something was switched. */
export function simSelect(sim: SimulatedStates, v: HouseViewer, e: { entityId: string | null; elementId: string | null }): boolean {
  const id = e.entityId;
  if (!id) {
    // a door with no contact opens and closes in the picture, as on the card; the viewer leaves that to its host here
    const core = (v as unknown as { core?: any }).core;
    const door = e.elementId ? core?._doors?.find((d: any) => !d.entity && d.node.userData.element === e.elementId) : null;
    if (!door) return false;
    core._toggleDoor(door);
    return true;
  }
  // lights and switches have gone through the adapter; a covering too, unless the tap was on a window around it
  const domain = id.slice(0, id.indexOf('.'));
  if (domain === 'light' || domain === 'switch' || (domain === 'cover' && !e.elementId) || !sim.tappable(id)) return false;
  if (domain === 'cover') sim.setCover(id, Number(sim.state(id)?.attributes?.current_position ?? 100) > 0 ? 0 : 100);
  else sim.turn(id, !sim.isOn(id));
  return true;
}
