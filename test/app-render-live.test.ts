// Render · Live (#81): when Live is offered and which house the dev server knows the draft by.
import { expect, test } from 'bun:test';
import { haAvailability } from '../src/app/ha-availability.ts';
import { houseKey } from '../src/app/render-live.ts';

const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test('Live is offered only with a configured connection, and says why not', async () => {
  expect(await haAvailability(answer(200, { configured: true, url: 'http://ha.test:8123' }))).toEqual({ ok: true, url: 'http://ha.test:8123' });
  const off = await haAvailability(answer(200, { configured: false, url: null }));
  expect(off.ok).toBe(false);
  expect(!off.ok && off.why).toMatch(/need a Home Assistant connection/);
  const stat = await haAvailability(answer(404, 'not found'));
  expect(!stat.ok && stat.why).toMatch(/no connection to Home Assistant/);
  const down = await haAvailability((async () => { throw new TypeError('offline'); }) as unknown as typeof fetch);
  expect(!down.ok && down.why).toMatch(/no connection to Home Assistant/);
});

test('the house key is the example or house folder name', () => {
  expect(houseKey('example: small-villa', 'house.yaml')).toBe('small-villa');
  expect(houseKey('house.yaml', 'house.yaml')).toBe('house.yaml');
  expect(houseKey(undefined, undefined)).toBe('draft');
});
