// The way in to Live (#985): Live is a file fetched later, so a press may have to wait for it, or not get it at all.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { RenderOpener, type LiveMode } from '../src/app/render-open.ts';

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const was = globalThis.document;
let dialog = false;
beforeEach(() => { dialog = false; (globalThis as any).document = { querySelector: () => (dialog ? {} : null) }; });
afterEach(() => { (globalThis as any).document = was; });

function setup() {
  const did: string[] = [], waits: boolean[] = [], toasts: string[] = [], idle: (() => void)[] = [];
  let hear = (_: any) => {}, loads: { yes(): void; no(): void }[] = [];
  const mode = { active: false, walking: { active: false },
    enter() { did.push('enter'); this.active = true; }, leave() { if (this.active) did.push('leave'); this.active = false; },
    walk(at: unknown) { did.push(`walk ${JSON.stringify(at)}`); this.active = true; }, automate() { did.push('automate'); this.active = true; },
    automateFrom(s: unknown) { did.push(`automate ${JSON.stringify(s)}`); }, viewChanged() { did.push('view'); }, edited(w: string) { did.push(`heard ${w}`); }, key() { did.push('key'); } };
  const ed: any = { doc: {}, session: 1, selection: { kind: 'item' }, ready: false, on: (f: any) => { hear = f; }, toast: (m: string) => toasts.push(m) };
  const live = new RenderOpener<LiveMode>({ ed, waiting: (on) => waits.push(on),
    load: () => new Promise((yes, no) => loads.push({ yes: () => yes(mode as any), no: () => no(new Error('not fetched')) })) }, (f) => idle.push(f));
  return { live, mode, ed, did, waits, toasts, idle, loads, hear: (w: string) => hear(w) };
}
const escape = () => { const e = { key: 'Escape', stopped: false, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; } }; return e as typeof e & KeyboardEvent; };

test('a press before Live is here is answered at once and opens it when it comes', async () => {
  const s = setup();
  s.live.toggle();
  expect([s.waits, s.live.waiting, s.live.active, s.did]).toEqual([[true], true, false, []]);
  s.loads[0]!.yes(); await settle();
  expect([s.waits, s.live.active, s.did]).toEqual([[true, false], true, ['enter']]);
});

test('switching quickly while it loads: the last press decides, it is fetched once and opened once', async () => {
  const s = setup();
  for (let i = 0; i < 4; i++) s.live.toggle();             // on, off, on, off
  s.loads[0]!.yes(); await settle();
  expect([s.did, s.live.active, s.waits.at(-1)]).toEqual([[], false, false]);
  s.live.toggle();                                         // it is here now: at once
  expect([s.did, s.live.active]).toEqual([['enter'], true]);
  s.live.toggle(); s.live.toggle();
  expect(s.did).toEqual(['enter', 'leave', 'enter']);

  const o = setup();
  for (let i = 0; i < 5; i++) o.live.toggle();             // ends on
  o.loads[0]!.yes(); await settle();
  expect([o.did, o.loads.length, o.waits]).toEqual([['enter'], 1, [true, false, true, false, true, false]]);
});

test('another view, or Escape, while it loads: Live does not open later on', async () => {
  const s = setup();
  s.live.enter(); s.live.leave();
  s.live.enter();
  const e = escape(); s.live.key(e);
  expect([e.stopped, s.live.waiting]).toEqual([true, false]);
  s.loads[0]!.yes(); await settle();
  expect(s.did).toEqual([]);
  // Escape is a dialog's while one is open
  const o = setup(); dialog = true; o.live.enter();
  const f = escape(); o.live.key(f);
  expect([f.stopped, o.live.waiting]).toEqual([false, true]);
});

test('it cannot be fetched: said once in plain words, and the next press tries again', async () => {
  const s = setup();
  s.live.toggle();
  s.loads[0]!.no(); await settle();
  expect([s.toasts.length, s.waits, s.live.active]).toEqual([1, [true, false], false]);
  expect(s.toasts[0]).toMatch(/could not be loaded.*try again/);
  s.live.toggle();
  expect(s.loads.length).toBe(2);
  s.loads[1]!.yes(); await settle();
  expect([s.did, s.toasts.length]).toEqual([['enter'], 1]);
});

test('a failure nobody waits for says nothing: fetched ahead, or taken back', async () => {
  const s = setup();
  s.live.ahead(); s.loads[0]!.no(); await settle();
  s.live.toggle(); s.live.toggle(); s.loads[1]!.no(); await settle();
  expect([s.toasts, s.loads.length, s.waits]).toEqual([[], 2, [true, false]]);
  // a press while the fetch ahead is on its way waits for that one, and is told
  s.live.ahead(); s.live.toggle();
  expect(s.loads.length).toBe(3);
  s.loads[2]!.no(); await settle();
  expect(s.toasts.length).toBe(1);
});

test('fetched ahead once, after the house is shown and not before', async () => {
  const s = setup();
  s.hear('doc');
  expect(s.idle.length).toBe(0);
  s.ed.ready = true;
  s.hear('model'); s.hear('status');
  expect([s.idle.length, s.loads.length]).toEqual([1, 0]);
  s.idle[0]!(); s.live.ahead();
  expect(s.loads.length).toBe(1);
  s.loads[0]!.yes(); await settle();
  s.live.ahead(); s.hear('doc'); s.live.viewChanged();
  expect([s.loads.length, s.did]).toEqual([1, ['heard doc', 'view']]);      // here, but not opened
});

test('Walk and "Automation with this" keep what they were asked for, but not into another house', async () => {
  const s = setup(), at = { x: 1, y: 2 };
  s.live.walk(at); s.loads[0]!.yes(); await settle();
  expect(s.did).toEqual(['walk {"x":1,"y":2}']);

  const a = setup();
  a.live.automateSelected(); a.ed.selection = null; a.loads[0]!.yes(); await settle();
  expect(a.did).toEqual(['automate {"kind":"item"}']);

  const o = setup();
  o.live.walk(at); o.ed.session = 2; o.loads[0]!.yes(); await settle();
  expect(o.did).toEqual(['walk undefined']);
});

test('with no house open a press does nothing', () => {
  const s = setup(); s.ed.doc = null;
  s.live.toggle(); s.live.walk();
  expect([s.loads.length, s.waits]).toEqual([0, []]);
});
