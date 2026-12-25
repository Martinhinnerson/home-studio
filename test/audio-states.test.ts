// #325: what Home Assistant reports about the players, apart from the estimates; and a listening place as a symbol only.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { buildSnapshot, emptyCapabilities } from '../src/ha/snapshot.ts';
import { compactState } from '../src/ha/live.ts';
import { ago, isPlayer, playerFacts, playerLine, playersOf, readingLine, type Reading } from '../src/app/audio-states.ts';
import { itemFootprint, itemSvg } from '../src/app/plan-items.ts';
import { deviceSymbols } from '../src/app/plan-devices.ts';
import { planDrawing } from '../src/app/plan.ts';
import { planPicks, planScene } from '../src/app/plan-pick.ts';
import { itemSize } from '../src/app/edits.ts';
import { planLayers } from '../src/cli/render-plan.ts';

const YAML = `house: A
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 6], outer: true}
      - {from: [6, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, rects: [[0.1, 0.1, 5.9, 5.9]]}
    devices:
      - {id: l, kind: speaker, type: speaker, at: [2, 4], entity: media_player.left}
      - {id: r, kind: speaker, type: speaker, at: [4, 4], entity: media_player.right}
      - {id: seat, kind: listening, type: box, at: [3, 2]}
`;
const house = () => loadHouse(YAML, { dir: '.', lenient: true }).house;
const state = { entity_id: 'media_player.left', state: 'playing', attributes: {
  volume_level: 0.35, is_volume_muted: false, source: 'TV', group_members: ['media_player.left', 'media_player.right', 'media_player.elsewhere'],
  media_title: 'SECRET TITLE', media_artist: 'SECRET ARTIST', app_name: 'SECRET APP', entity_picture: '/SECRET.jpg', friendly_name: 'SECRET NAME', user_id: 'SECRET USER',
} };
const snap = (states: any[], status = 'connected') => buildSnapshot({ states }, {
  instance: { id: 'ha:x', url: 'http://x', haVersion: null, name: null, timeZone: null }, revision: 1,
  fetchedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  connection: { status: status as never, since: '2026-01-01T00:00:00Z', reason: null }, capabilities: emptyCapabilities(),
});

test('a player is shown by an allow-list: never what it plays or who by', () => {
  const r: Reading = { snapshot: snap([state]), at: Date.now(), ok: true };
  const players = playersOf(house(), r);
  const names: Record<string, string> = { 'media_player.right': 'Speaker 2' };
  const facts = playerFacts(players.get('l')!, e => names[e]);
  expect(Object.fromEntries(facts.map(f => [f.key, f.value]))).toEqual({ state: 'Playing', volume: '35 %', muted: 'No', source: 'TV', group: 'Speaker 2, 1 player not on the plan' });
  expect(JSON.stringify([...players.values(), facts])).not.toMatch(/SECRET/);
  expect(JSON.stringify(facts)).not.toContain('media_player.');
  expect(playerLine(players.get('l')!)).toBe('Playing, volume 35 %');
  expect(playerFacts(players.get('r')!, () => undefined).map(f => f.value)).toEqual(['No state for this player']);
});

test('unavailable and unknown states say so, and nothing more for an unavailable one', () => {
  const of = (s: string) => playerFacts({ entity: 'media_player.a', speaker: 'l', found: true, state: s, volume: 0.5, muted: true }, () => undefined);
  expect(of('unavailable').map(f => f.value)).toEqual(['Unavailable']);
  expect(of('weird-state')[0]!.value).toBe('Unknown');
  expect(playerLine({ entity: 'media_player.a', speaker: 'l', found: true, state: 'idle', volume: 0.5, muted: true })).toBe('Idle, volume 50 %, muted');
  expect(isPlayer('media_player.a')).toBe(true);
  expect(isPlayer('light.a')).toBe(false);
});

test('the snapshot leaves out what a player plays; the live stream says muted and the group', () => {
  const a = snap([state]).states[0]!.attributes;
  expect(Object.keys(a).sort()).toEqual(['friendly_name', 'group_members', 'is_volume_muted', 'source', 'volume_level']);
  expect(compactState(state).attributes).toMatchObject({ is_volume_muted: false, group_members: state.attributes.group_members, media_title: 'SECRET TITLE' });
});

test('the line says how old the reading is, or that there is no connection', () => {
  expect(ago(1000)).toBe('just now');
  expect(ago(30_000)).toBe('30 s ago');
  expect(ago(600_000)).toBe('10 min ago');
  const at = Date.parse('2026-01-01T00:10:00Z');
  expect(readingLine(null, at)).toBe('Reading from Home Assistant…');
  expect(readingLine({ snapshot: null, at, ok: false }, at)).toBe('Not connected to Home Assistant');
  expect(readingLine({ snapshot: snap([]), at, ok: true }, at + 12_000)).toBe('Read 12 s ago');
  expect(readingLine({ snapshot: snap([]), at, ok: false }, at + 12_000)).toBe('Not connected to Home Assistant. What is shown was read 12 s ago.');
  expect(readingLine({ snapshot: snap([], 'disconnected'), at, ok: true }, at)).toContain('read 10 min ago');
});

test('a listening place is only its symbol, with its facing, in the plan and in drawings', () => {
  const floor = house().floors[0]!, seat = floor.devices.find(d => d.uid === 'seat')!;
  expect(itemFootprint(seat)).toBeNull();
  expect(itemSize(seat)).toEqual([0.22, 0.22]);
  expect(itemSvg(floor)).not.toContain('data-uid="seat"');
  const [symbol] = deviceSymbols(floor).filter(s => s.uid === 'seat');
  expect(symbol).toMatchObject({ marker: true });
  expect(Math.round(symbol!.facing!)).toBe(90);        // toward its speakers, north
  for (const svg of [planDrawing(floor), planLayers(floor, ['furniture', 'devices'])]) {
    expect(svg).toContain('data-facing="90"');
    expect(svg.match(/data-uid="seat"/g)).toHaveLength(1);
  }
});

test('a finger takes a listening place 22 px from its middle; a mouse only near the symbol', () => {
  const h = house(), floor = h.floors[0]!, scene = planScene(loadHouse(YAML, { dir: '.' }).document.raw(), floor, 0);
  const at: [number, number] = [3.3, 2];
  const hit = (reach?: number) => planPicks(scene, at, { tol: 0.06, only: ['devices'], reach }).map(x => x.uid);
  expect(hit()).not.toContain('seat');
  expect(hit(0.4)).toContain('seat');
});
