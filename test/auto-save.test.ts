// #806: when "Save automatically" saves, with a clock of its own. The file, the server and the panel: test/browser/auto-save.ts.
import { expect, test } from 'bun:test';
import { AGAIN_MS, AutoSave, QUIET_MS, type Clock } from '../src/app/auto-save.ts';
import { homeLine, homeMore } from '../src/app/home-words.ts';

class FakeClock implements Clock {
  now = 0;
  jobs: { at: number; run: () => void }[] = [];
  set(run: () => void, ms: number) { const job = { at: this.now + ms, run }; this.jobs.push(job); return job; }
  clear(job: any) { this.jobs = this.jobs.filter((j) => j !== job); }
  async go(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const next = this.jobs.filter((j) => j.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.now = next.at;
      this.clear(next);
      next.run();
      await settle();
    }
    this.now = end;
  }
}
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function made(on = true) {
  const clock = new FakeClock();
  const w = { session: 1, text: 'a', saved: 'a', connected: true, busy: false, reads: true, allowed: true, fail: null as Error | null, writes: [] as string[], told: [] as (string | null)[], hold: null as Promise<void> | null };
  const auto = new AutoSave({
    house: () => ({ session: w.session, text: w.text }), dirty: () => w.text !== w.saved, connected: () => w.connected, busy: () => w.busy, reads: () => w.reads, hindrance: async () => (w.allowed ? null : { line: 'ask', more: '' }),
    save: async () => {
      const { text } = w;
      w.writes.push(text);
      if (w.hold) await w.hold;
      if (w.fail) throw w.fail;
      w.saved = text;
    },
    trouble: (e) => ({ line: (e as Error).message, more: '' }), told: (s) => w.told.push(s?.line ?? null),
  }, clock);
  auto.turn(on, false);
  const edit = (text: string) => { w.text = text; auto.look(); };
  return { w, auto, clock, edit };
}

test('off: nothing is ever saved', async () => {
  const { w, clock, edit } = made(false);
  edit('b');
  await clock.go(60_000);
  expect([w.writes, clock.jobs]).toEqual([[], []]);
});

test('once, a few seconds after the last edit', async () => {
  const { w, clock, edit } = made();
  edit('b');
  await clock.go(QUIET_MS - 1);
  edit('c');
  await clock.go(QUIET_MS - 1);
  expect(w.writes).toEqual([]);
  await clock.go(1);
  expect(w.writes).toEqual(['c']);
  await clock.go(60_000);
  expect(w.writes).toEqual(['c']);
  edit('b');      // undo, after it was saved
  await clock.go(QUIET_MS);
  expect(w.writes).toEqual(['c', 'b']);
  edit('d');
  edit('b');      // back to what the file holds
  await clock.go(QUIET_MS);
  expect([w.writes.length, clock.jobs]).toEqual([2, []]);
});

test('waits while something is under way, also when it began as the browser was asked', async () => {
  const { w, clock, edit } = made();
  edit('b');
  w.busy = true;
  await clock.go(20_000);
  expect(w.writes).toEqual([]);
  w.busy = false;
  await clock.go(AGAIN_MS);
  expect(w.writes).toEqual(['b']);
  edit('c');
  let looks = 0;
  Object.defineProperty(w, 'busy', { get: () => looks++ === 1 });      // free when due, busy a moment later
  await clock.go(QUIET_MS);
  expect(w.writes).toEqual(['b']);
  await clock.go(AGAIN_MS);
  expect(w.writes).toEqual(['b', 'c']);
});

test('a house without a home waits for one; one just opened, also a draft, waits for an edit', async () => {
  const { w, auto, clock, edit } = made();
  w.connected = false;
  edit('b');
  await clock.go(60_000);
  expect([w.writes, clock.jobs]).toEqual([[], []]);
  w.connected = true;
  auto.look();
  await clock.go(QUIET_MS);
  expect(w.writes).toEqual(['b']);
  edit('c');
  Object.assign(w, { session: 2, text: 'draft', saved: 'x' });
  auto.look();
  await clock.go(60_000);
  expect(w.writes).toEqual(['b']);
  edit('draft 2');
  await clock.go(QUIET_MS);
  expect(w.writes).toEqual(['b', 'draft 2']);
});

test('switched on by the person: what is not saved yet is saved; switched off: what waits is not', async () => {
  const { w, auto, clock, edit } = made(false);
  edit('b');
  auto.turn(true);
  await clock.go(QUIET_MS);
  expect(w.writes).toEqual(['b']);
  edit('c');
  auto.turn(false);
  await clock.go(60_000);
  expect(w.writes).toEqual(['b']);
});

test('edits made during a save are saved next, and two saves never overlap', async () => {
  const { w, auto, clock, edit } = made();
  let done = () => {};
  w.hold = new Promise((r) => { done = r; });
  edit('b');
  await clock.go(QUIET_MS);
  expect(auto.running).not.toBeNull();
  edit('c');
  await clock.go(20_000);
  expect(w.writes).toEqual(['b']);
  w.hold = null;
  done();
  await settle();
  expect([auto.running, w.saved]).toEqual([null, 'b']);
  await clock.go(AGAIN_MS);
  expect([w.writes, w.saved]).toEqual([['b', 'c'], 'c']);
});

test('a save that fails is said once and tried again only after another edit', async () => {
  const { w, auto, clock, edit } = made();
  w.fail = new Error('locked');
  edit('b');
  await clock.go(600_000);
  for (let i = 0; i < 5; i++) auto.look();
  await clock.go(600_000);
  expect([w.writes, w.told, auto.stopped?.line]).toEqual([['b'], ['locked'], 'locked']);
  edit('c');
  await clock.go(QUIET_MS);
  expect([w.writes, w.told]).toEqual([['b', 'c'], ['locked']]);
  w.fail = null;
  edit('d');
  await clock.go(QUIET_MS);
  expect([w.saved, w.told, auto.stopped]).toEqual(['d', ['locked', null], null]);
});

test("the person's own save clears what was said", async () => {
  const { w, auto, clock, edit } = made();
  w.fail = new Error('changed');
  edit('b');
  await clock.go(QUIET_MS);
  w.saved = 'b';
  auto.look();
  expect([w.told, auto.stopped]).toEqual([['changed', null], null]);
});

test('never without permission, and never a house that would not open again', async () => {
  const { w, auto, clock, edit } = made();
  w.allowed = false;
  edit('b');
  await clock.go(60_000);
  expect([w.writes, auto.stopped?.line]).toEqual([[], 'ask']);
  w.allowed = true;
  w.reads = false;
  edit('c');
  await clock.go(60_000);
  expect([w.writes, auto.stopped?.line]).toEqual([[], 'Not saved: the house has a mistake in it']);
  w.reads = true;
  edit('d');
  await clock.go(QUIET_MS);
  expect([w.writes, auto.stopped]).toEqual([['d'], null]);
});

test('another house opened during a save: its outcome is not said of the new one', async () => {
  const { w, auto, clock, edit } = made();
  let fail = (_: Error) => {};
  w.hold = new Promise((_, no) => { fail = no; });
  edit('b');
  await clock.go(QUIET_MS);
  Object.assign(w, { session: 2, text: 'x', saved: 'x' });
  auto.look();
  fail(new Error('gone'));
  await settle();
  expect([w.told, auto.stopped]).toEqual([[], null]);
});

test('beside the name: why it was not saved, while there is something to save', () => {
  const source = { name: 'house.yaml', handle: {} as FileSystemFileHandle, home: { file: 'house.yaml', kind: 'folder', folder: 'cottage' } as const }, stopped = { line: 'Why', more: 'More' };
  expect([homeLine({ source, dirty: true, stopped }), homeMore({ source, dirty: true, stopped })]).toEqual(['Why', 'More']);
  expect(homeLine({ source, dirty: false, stopped })).toBe('Saved to house.yaml in cottage');
});
