// What Studio sends through the panel's plain passage to Home Assistant (op `ws`, #983): the panel refuses messages that
// make Home Assistant do something (ACTING_MESSAGES), so none of what the editor needs may be among them. The list is read
// from the source: a new sender or message type fails here until it is in the list, which ha-home-studio's
// tests/test_panel_live.py sends through the panel itself.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTING_MESSAGES } from '../src/ha/host-live.ts';
import { panelHistory, panelInstance, panelPlaces } from '../src/app/ha-panel-live.ts';

const SRC = join(import.meta.dir, '../src');
const SENT = ['config/area_registry/list', 'config/device_registry/list', 'config/entity_registry/list', 'energy/get_prefs', 'get_config', 'get_services', 'get_states', 'history/history_during_period',
  'home_studio/studio/activate', 'home_studio/studio/context', 'home_studio/studio/draft', 'home_studio/studio/files/have', 'home_studio/studio/info', 'home_studio/studio/save', 'home_studio/studio/versions', 'logbook/get_events', 'trace/contexts', 'trace/get'];

test('every message the editor sends through the panel is known, and none is refused', () => {
  const senders = ['app', 'ha'].flatMap((d) => (readdirSync(join(SRC, d), { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => join(d, f)))
    .filter((f) => /\(\s*'ws'|\bws(<[^(]*>)?\(\{/.test(readFileSync(join(SRC, f), 'utf8')));
  expect(senders.sort()).toEqual(['app/ha-panel-live.ts', 'app/ha-panel-why.ts', 'app/walk-link.ts', 'ha/panel-page.ts']);
  // `places.ts` writes the message for where a robot has been; why.ts and history-read.ts ask through ha-panel-why.ts
  const found = new Set([...senders, 'app/ha-panel-why.ts', 'ha/places.ts', 'ha/why.ts', 'ha/history-read.ts'].flatMap((f) => [...readFileSync(join(SRC, f), 'utf8').matchAll(/'(get_(?:states|config|services)|(?:home_studio|config|history|energy|logbook|trace|recorder|frontend|auth)\/[a-z_/]+|call_service|execute_script|fire_event|subscribe_\w+)'/g)].map((m) => m[1]!)));
  expect([...found].sort()).toEqual(SENT);
  expect(SENT.filter((t) => ACTING_MESSAGES.has(t))).toEqual([]);
});

test('as the functions really send them', async () => {
  const sent: any[] = [], request = (async (op: string, body: any) => { sent.push([op, body.msg.type]); return {}; }) as any;
  await panelInstance(request, 'x');
  await panelPlaces(request, ['device_tracker.x'], 'a', 'b');
  await panelHistory(request, ['light.x'], 'a', 'b');
  expect(sent).toEqual([['ws', 'get_config'], ['ws', 'history/history_during_period'], ['ws', 'history/history_during_period']]);
});

test('acting messages are refused, reading ones that Home Assistant has are not', () => {
  for (const t of ['call_service', 'execute_script', 'fire_event']) expect(ACTING_MESSAGES.has(t)).toBe(true);
  for (const t of ['energy/get_prefs', 'logbook/get_events', 'recorder/statistics_during_period', 'get_services', 'config/entity_registry/get']) expect(ACTING_MESSAGES.has(t)).toBe(false);
});
