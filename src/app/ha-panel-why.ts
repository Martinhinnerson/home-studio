// "Why did this change?" inside Home Assistant's panel (#988): src/ha/why.ts, as on the dev server, over the panel's plain
// passage. Reads only (READ_ONLY); nothing is kept: the answer goes into the box that asked. Loaded when it is asked for.
import { HaError, READ_ONLY } from '../ha/client.ts';
import type { HaReader } from '../ha/history-read.ts';
import { buildSnapshot, emptyCapabilities, type CapabilityName } from '../ha/snapshot.ts';
import { readWhy } from '../ha/why.ts';
import type { WhyAnswer } from '../core/why-answer.ts';
import type { Request } from './ha-panel-live.ts';

/** Home Assistant's connection as readWhy takes it. A lost one ends the answer; a refusal is told by its own code. */
export function panelReader(request: Request): HaReader {
  return {
    async request(type, extra = {}, timeoutMs = 15_000) {
      if (!READ_ONLY.has(type)) throw new HaError(`refused to send '${type}': only reads`, 'protocol');
      try { return await request('ws', { msg: { ...extra, type } }, timeoutMs); } catch (e: any) {
        const code = String(e?.code ?? 'error');                     // 1 and 3: home-assistant-js-websocket cannot connect, or lost it
        throw new HaError(String(e?.message ?? code), code === 'timeout' ? 'timeout' : ['not_ready', '1', '3'].includes(code) ? 'connect' : 'protocol', code);
      }
    },
  };
}

export async function panelWhy(request: Request, house: unknown, entity: string, at: number): Promise<WhyAnswer> {
  const c = panelReader(request), capabilities = emptyCapabilities();
  const part = async (name: CapabilityName, type: string): Promise<any> => {
    try { const v = await c.request(type); capabilities[name] = { status: 'available', via: type }; return v; }
    catch (e) { if ((e as HaError).code === 'connect') throw e; return undefined; }
  };
  const [config, states, areas, devices, entities] = await Promise.all([part('live', 'get_config'), part('states', 'get_states'), part('areas', 'config/area_registry/list'), part('devices', 'config/device_registry/list'), part('entities', 'config/entity_registry/list')]);
  const now = new Date().toISOString();
  const snapshot = buildSnapshot({ config, states: states ?? [], areas, devices, entities }, {
    instance: { id: 'ha:panel', url: location.origin, haVersion: config?.version ?? null, name: config?.location_name ?? null, timeZone: config?.time_zone ?? null },
    revision: 1, fetchedAt: now, updatedAt: now, connection: { status: 'connected', since: now }, capabilities } as unknown as Parameters<typeof buildSnapshot>[1]);
  return readWhy(c, { entity, at: Math.min(at, Date.now()), snapshot, house });
}
