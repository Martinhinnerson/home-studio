// What Home Assistant's Energy settings add to the placement guide (#959): which waiting device is the home's battery or the
// inverter behind the solar panels, and the panels themselves, which belong on a roof. Pure.
import type { HaSnapshotV1, SnapEntity } from '../ha/snapshot.ts';
import { energySettings, solarGroups, type EnergySources, type SolarSource } from './energy-model.ts';
import { rawRoofs, roofSrcPrefix } from './roof-level.ts';
import type { P2 } from './spec.ts';

const readings = (s: { power: { entity: string }[][]; energy: string[] }) => [...s.power.flat().map((p) => p.entity), ...s.energy];

/** Is this device the battery, or what the panels are read from? With the entity that says most about it now. One that does
 *  both is the inverter; the battery is then a device of its own only when Home Assistant has one. */
export function sourceOf(sources: EnergySources | undefined, es: SnapEntity[]): { kind: 'meter'; entity: SnapEntity; energy: 'battery' | 'inverter'; humidity?: undefined } | null {
  if (!sources) return null;
  const first = (ids: (string | undefined)[]) => ids.map((id) => es.find((e) => e.entity_id === id)).find(Boolean);
  const solar = first(sources.solar.flatMap(readings));
  if (solar) return { kind: 'meter', entity: solar, energy: 'inverter' };
  const battery = first(sources.battery.flatMap((b) => [b.soc, ...readings(b)]));
  return battery ? { kind: 'meter', entity: battery, energy: 'battery' } : null;
}

/** The entity a group of panels is bound to: the power when there is a sensor for it. */
const panelEntity = (s: SolarSource) => s.power.find((w) => w.length === 1)?.[0]!.entity ?? s.energy[0];

/** Every group of panels in the Energy settings, with where it lies (`where`) once a group on a roof has its entity. */
export function panelsToPlace(raw: any, snap: Pick<HaSnapshotV1, 'energy' | 'entities' | 'states'>): { id: string; name: string; entity: string; where?: string; unavailable: boolean }[] {
  const groups = solarGroups(raw), file = energySettings(raw).solar ?? [];
  return (snap.energy?.solar ?? []).flatMap((s) => {
    const entity = panelEntity(s), mine = readings(s);
    // a meter that is no entity of Home Assistant's (a statistic from elsewhere) cannot be bound
    const e = (snap.entities ?? []).find((x) => x.entity_id === entity);
    if (!entity || !e || e.disabled) return [];
    const where = groups.find((g) => g.entity && mine.includes(g.entity))?.id ?? file.find((f) => f.roof && mine.includes(f.entity))?.roof;
    const state = (snap.states ?? []).find((x) => x.entity_id === entity)?.state;
    return [{ id: `energy:${s.id}`, name: s.name ?? e.name, entity, ...(where ? { where } : {}), unavailable: !e.has_state || state === 'unavailable' }];
  });
}

/** Binds the panels at a point: a drawn group with no entity on the roof there, else new ones on it. null: no roof for them. */
export function panelsCommand(raw: any, entity: string, at: P2): Record<string, unknown> | null {
  const roofs = rawRoofs(raw).map((r, i) => ({ r, ref: `${roofSrcPrefix(raw)}[${i}]` })).filter(({ r }) => r && r.type !== 'flat' && !r.follow);
  const over = (r: any) => { const q = r.rect; return Array.isArray(q) && at[0] >= Math.min(q[0], q[2]) && at[0] <= Math.max(q[0], q[2]) && at[1] >= Math.min(q[1], q[3]) && at[1] <= Math.max(q[1], q[3]); };
  // a roof without a rect lies over its floor's outer walls: the house's main roof
  const roof = roofs.find(({ r }) => over(r)) ?? roofs.find(({ r }) => !r.rect) ?? (roofs.length === 1 ? roofs[0] : undefined);
  if (!roof) return null;
  const free = (Array.isArray(roof.r.solar) ? roof.r.solar : []).findIndex((s: any) => s && !s.entity);
  return free >= 0 ? { op: 'solar.set', solar: `${roof.ref}.solar[${free}]`, entity } : { op: 'solar.add', roof: roof.ref, entity };
}
