// #816: when a saved house is sent to Home Assistant's draft by itself, with a clock of its own. Whether it may be sent:
// test/house-ha-api.test.ts. The dialog and the mark: test/browser/ha-part.ts.
import { expect, test } from 'bun:test';
import { AFTER_MS, AfterSave, WAIT_MS } from '../src/app/after-save.ts';
import { FakeClock, settle } from './fake-clock.ts';

function made(on = true) {
  const clock = new FakeClock(), w = { on, busy: false, text: 'a', sent: [] as string[], done: [] as string[], fail: false, hold: null as Promise<void> | null };
  const after = new AfterSave<string>({
    on: () => w.on, busy: () => w.busy, done: (h) => w.done.push(h),
    send: async (h) => { w.sent.push(`${h}:${w.text}`); if (w.hold) await w.hold; if (w.fail) throw new Error('not reachable'); },
  }, clock);
  return { w, after, clock, save: (text: string) => { w.text = text; after.saved('house'); } };
}

test('off: a save starts nothing; switched off while waiting: nothing is sent', async () => {
  const { w, clock, save } = made(false);
  save('b');
  expect(clock.jobs).toEqual([]);
  w.on = true;
  save('c');
  w.on = false;
  await clock.go(10 * AFTER_MS);
  expect([w.sent, clock.jobs]).toEqual([[], []]);
});
test('once, when it has been quiet since the last of many saves, and then the newest text', async () => {
  const { w, clock, save } = made();
  for (const text of ['b', 'c', 'd', 'e']) { save(text); await clock.go(AFTER_MS - 1); }
  expect(w.sent).toEqual([]);
  await clock.go(1);
  expect([w.sent, w.done]).toEqual([['house:e'], ['house']]);
  await clock.go(10 * AFTER_MS);
  expect(w.sent.length).toBe(1);
});
test('one at a time: what was saved during a send goes after it', async () => {
  const { w, clock, save } = made();
  let go = () => {};
  w.hold = new Promise((r) => { go = r; });
  save('b');
  await clock.go(AFTER_MS);
  save('c');
  await clock.go(4 * AFTER_MS);
  expect(w.sent).toEqual(['house:b']);
  go();
  await settle();
  await clock.go(WAIT_MS);
  expect(w.sent).toEqual(['house:b', 'house:c']);
});
test('not reachable: no new try by itself, one after the next save', async () => {
  const { w, clock, save } = made();
  w.fail = true;
  save('b');
  await clock.go(20 * AFTER_MS);
  expect([w.sent.length, w.done.length, clock.jobs.length]).toEqual([1, 1, 0]);
  w.fail = false;
  save('b');
  await clock.go(AFTER_MS);
  expect(w.sent.length).toBe(2);
});
test('it waits while the dialog is open, and is dropped when another house is opened', async () => {
  const { w, after, clock, save } = made();
  w.busy = true;
  save('b');
  await clock.go(3 * AFTER_MS);
  expect(w.sent).toEqual([]);
  w.busy = false;
  await clock.go(WAIT_MS);
  expect(w.sent.length).toBe(1);
  save('c');
  after.drop();
  await clock.go(3 * AFTER_MS);
  expect(w.sent.length).toBe(1);
});
