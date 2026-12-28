// The safety net under patched edits (#657, src/core/document-check.ts): the parsed house file is held wrong on
// purpose, and nothing may be written from it on any route.
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';
import { checkWork, HouseStateError, testHooks } from '../src/core/document-check.ts';
import { Editor } from '../src/app/editor.ts';
import type { Source } from '../src/app/files.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { editHouse } from '../src/cli/edit.ts';
import { recipeRun } from '../src/cli/recipe.ts';
import { acceptProposal, propose } from '../src/cli/proposal-store.ts';
import { adoptAlt, createAlt } from '../src/cli/alt.ts';
import { runJob } from '../src/cli/mcp/job.ts';

const HOUSE = `house: Trial   # keep me
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [3, 0]}
      - {from: [3, 0], to: [3, 2.6], openings: [{type: door, offset: 0.2, width: 0.8}]}
      - {from: [3, 2.6], to: [0, 2.6]}
      - {from: [0, 2.6], to: [0, 0]}
    rooms:
      - {key: bath, name: Bathroom, rects: [[0, 0, 3, 2.6]]}
    furniture:
      - {type: chair, id: chair, at: [1, 1]}
`;
const ADD = [{ op: 'item.add', floor: 'ground', type: 'chair', id: 'second', at: [2, 2] }];
const rev = (text: string) => createHash('sha256').update(text).digest('base64url');
const LOST = 'lost track of the house file';

/** Every patched change leaves the held file one character wrong, as a fault in the patcher would. */
const breakIt = () => { testHooks.afterPatch = (doc) => { const r = doc.contents!.range!; doc.contents!.range = [r[0], r[1], r[2] + 1]; }; };
afterEach(() => { testHooks.afterPatch = undefined; });

let dir = '';
beforeAll(async () => { dir = await realpath(await mkdtemp(join(tmpdir(), 'hs-state-'))); });
afterAll(() => rm(dir, { recursive: true, force: true }));
let n = 0;
async function house(): Promise<{ file: string; name: string }> {
  const name = `h${++n}.yaml`, file = join(dir, name);
  await writeFile(file, HOUSE);
  return { file, name };
}
const untouched = async (file: string) => expect(await readFile(file, 'utf8')).toBe(HOUSE);
const refused = async (run: () => Promise<unknown>) => {
  let said = '';
  try { await run(); } catch (e: any) { said = `${e.message} ${JSON.stringify(e.error ?? '')}`; }
  expect(said).toContain(LOST);
};

describe('HouseDocument', () => {
  test('a sound file passes; a wrong one gives out no text, ever again, and is not parsed over', () => {
    const d = HouseDocument.parse(HOUSE);
    d.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 2] });
    d.check();
    const good = d.toString();
    breakIt();
    d.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 1] });
    const copy = d.clone();
    expect(() => d.toString()).toThrow(HouseStateError);
    expect(() => copy.toString()).toThrow(HouseStateError);
    expect(() => d.set(['house'], 'Other name')).toThrow(HouseStateError);   // a full parse would hide it
    expect(() => d.toString()).toThrow(HouseStateError);
    expect(good).toContain('at: [2, 2]');
  });
  test('the same text checked twice (a change tried on a copy, then made): parsed once, and a wrong copy is still caught (#824)', () => {
    const d = HouseDocument.parse(HOUSE);
    const trial = d.clone(), before = checkWork.parsed;
    trial.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 2] });
    trial.check();
    d.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 2] });
    d.check();
    expect(checkWork.parsed).toBe(before + 1);
    expect(d.toString()).toBe(trial.toString());
    expect(d.toString()).toBe(HouseDocument.parse(d.toString()).toString());
    // the same text again, held wrong this time: the remembered parse does not let it through
    const sound = d.clone();
    sound.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 1] });
    sound.check();
    breakIt();
    d.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 1] });
    expect(() => d.check()).toThrow(HouseStateError);
    expect(() => d.toString()).toThrow(HouseStateError);
    expect(sound.toString()).toContain('at: [2, 1]');
  });
  test('the details name nothing of the house', () => {
    const d = HouseDocument.parse(HOUSE);
    breakIt();
    d.insert(['floors', 0, 'furniture'], 9, { type: 'chair', name: 'Hemlig stol', at: [2, 2] });
    let detail = '';
    try { d.check(); } catch (e) { detail = (e as HouseStateError).detail; }
    expect(detail).toMatch(/^range at 0: .*; 1 patched, last lines at \d+, \d+ long; \d+ characters; yaml /);
    for (const word of ['Trial', 'chair', 'Hemlig', 'bath', 'keep me', 'furniture']) expect(detail).not.toContain(word);
  });
  test('nothing patched, nothing parsed again', () => {
    const d = HouseDocument.parse(HOUSE);
    (d as any).doc.contents.range = [0, 0, 0];                // would be noticed by a check
    d.set(['floors', 0, 'walls', 0, 'to'], [3.5, 0]);        // a number for a number is patchNumbers, not splice
    expect(() => d.toString()).not.toThrow();
  });
});

describe('nothing is written from a wrong held file', () => {
  test('the command line: edit --write, and a dry run says so too', async () => {
    const { file } = await house();
    breakIt();
    for (const write of [false, true]) await refused(() => editHouse({ file, expected: rev(HOUSE), write, batch: async () => ADD }));
    await untouched(file);
    testHooks.afterPatch = undefined;
    await editHouse({ file, expected: rev(HOUSE), write: true, batch: async () => ADD });
    expect(await readFile(file, 'utf8')).toContain('second');
  });
  test('recipe --write', async () => {
    const { file } = await house();
    breakIt();
    await refused(() => recipeRun({ file, name: 'bathroom', params: {}, expect: rev(HOUSE), write: true }));
    await untouched(file);
    testHooks.afterPatch = undefined;
    await recipeRun({ file, name: 'bathroom', params: {}, expect: rev(HOUSE), write: true });
    expect(await readFile(file, 'utf8')).not.toBe(HOUSE);
  });
  test('proposal accept', async () => {
    const { file } = await house();
    const p = await propose(file, { title: 'A chair', reason: 'To sit', ops: ADD }, rev(HOUSE));
    breakIt();
    await refused(() => acceptProposal(file, p.id, { expect: rev(HOUSE) }));
    await untouched(file);
    testHooks.afterPatch = undefined;
    await acceptProposal(file, p.id, { expect: rev(HOUSE) });
    expect(await readFile(file, 'utf8')).toContain('second');
  });
  test('alternative adopt', async () => {
    const { file } = await house();
    await createAlt(file, 'chair', { ops: ADD as never });    // gives the house its ids, soundly
    const before = await readFile(file, 'utf8');
    breakIt();
    await refused(() => adoptAlt(file, 'chair', true));
    expect(await readFile(file, 'utf8')).toBe(before);
    testHooks.afterPatch = undefined;
    await adoptAlt(file, 'chair', true);
    expect(await readFile(file, 'utf8')).toContain('second');
  });
  test('MCP apply', async () => {
    const { file, name } = await house();
    breakIt();
    const run = () => runJob({ tool: 'apply', args: { house: name, expect: rev(HOUSE), ops: ADD }, root: dir });
    let said = '';
    try { said = JSON.stringify(await run()); } catch (e) { said = (e as Error).message; }
    expect(said).toContain(LOST);
    await untouched(file);
  });
});

describe('the editor', () => {
  const source: Source = { label: 'a', name: 'a.yaml', readFile: async () => new Uint8Array() };
  function editor() {
    const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
    try {
      const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
      ed.rebuild = () => {};
      ed.toast = () => {};
      ed.load(HOUSE, source);
      return ed;
    } finally {
      if (prev) Object.defineProperty(globalThis, 'document', prev);
      else Reflect.deleteProperty(globalThis, 'document');
    }
  }
  test('takes the change back, keeps earlier work, and save and the draft hold only that', async () => {
    const ed = editor(), log = spyOn(console, 'error').mockImplementation(() => {});
    expect(ed.edit((d) => d.set(['house'], 'Mine'))).toBe(true);
    const good = ed.doc!.toString(), drafts: (string | null)[] = [];
    const update = ed.drafts.update.bind(ed.drafts);
    ed.drafts.update = (...a: Parameters<typeof update>) => { drafts.push(a[0]); };
    breakIt();
    // one that only the check at the end sees, and one where the caller swallows the error on the way
    expect(ed.edit((d) => d.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 2] }))).toBe(false);
    expect(ed.edit((d) => { d.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 2] }); try { d.set(['house'], 'x'); } catch { /* carries on */ } })).toBe(false);
    testHooks.afterPatch = undefined;
    expect(ed.refusal).toContain(LOST);
    expect(ed.doc!.toString()).toBe(good);
    expect(drafts).toEqual([]);                                  // nothing to keep: the refused change never reached it
    let written = '';
    expect(await ed.save(false, async (_s, text) => { written = text; return { kind: 'downloaded' }; })).toBe('downloaded');
    expect(written).toBe(good);
    ed.undo();
    expect(ed.doc!.toString()).toBe(HOUSE);                      // undo is as before: the refused change is no step
    log.mockRestore();
  });
  test('a file that went wrong outside an edit is neither saved nor drafted', async () => {
    const ed = editor();
    let wrote = 0;
    breakIt();
    ed.doc!.insert(['floors', 0, 'furniture'], 9, { type: 'chair', at: [2, 2] });   // past edit()
    testHooks.afterPatch = undefined;
    await expect(ed.save(false, async () => { wrote++; return { kind: 'downloaded' }; })).rejects.toThrow(LOST);
    expect(() => ed.dirty).toThrow(LOST);
    expect(wrote).toBe(0);
  });
});
