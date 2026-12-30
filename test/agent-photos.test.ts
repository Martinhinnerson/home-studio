// Planning from room photos (#403): what the page may send, the rules for proposals made from photos, and how the
// photos reach the agent (the fake provider, and the Claude provider against the stand-in claude). No real model.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFileSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { claudeArgs, createClaudeProvider, mcpConfig } from '../src/agent/claude.ts';
import { createFakeProvider } from '../src/agent/fake.ts';
import { jpegProblem, parsePhotos, photoProblems, withPhotoRules } from '../src/agent/photos.ts';
import { PHOTO_RULES_ENV, type Provider, type TurnRequest } from '../src/agent/provider.ts';
import { AgentSessions, parseChatRequest } from '../src/agent/sessions.ts';
import type { AgentEvent, ChatRequest } from '../src/agent/protocol.ts';
import { acceptProposal, propose } from '../src/cli/proposal-store.ts';
import { revisionOf } from '../src/agent/sessions.ts';

const FIXTURE = resolve(import.meta.dir, 'fixtures/editor/house.yaml');
const DRAFT = readFileSync(FIXTURE, 'utf8');
const FAKE_CLAUDE = resolve(import.meta.dir, 'fixtures/agent/fake-claude.ts');
// the markers a canvas writes: SOI, APP0 (JFIF), then the image data (SOS); and one with an Exif block
const seg = (m: number, body: number[]) => [0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const JFIF = seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const clean = Uint8Array.from([0xff, 0xd8, ...JFIF, ...seg(0xdb, [0, 1, 2]), 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
const exif = Uint8Array.from([0xff, 0xd8, ...seg(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0, 9, 9]), 0xff, 0xda, 0, 2, 0xff, 0xd9]);
const photo = (b = clean) => ({ type: 'image/jpeg' as const, data: Buffer.from(b).toString('base64') });

let base: string;
const made: AgentSessions[] = [];
beforeAll(async () => { base = await mkdtemp(join(tmpdir(), 'hs-photos-')); });
afterAll(async () => { await Promise.all(made.map((s) => s.close())); await rm(base, { recursive: true, force: true }); });
const sessions = (providers: Provider[]) => { const s = new AgentSessions({ providers, root: base }); made.push(s); return s; };
async function turn(s: AgentSessions, r: ChatRequest): Promise<AgentEvent[]> {
  const ev: AgentEvent[] = [];
  await (await s.start(r)).run((e) => ev.push(e), new AbortController().signal);
  return ev;
}

describe('what the page sends', () => {
  test('re-encoded JPEGs only, within the limits; known sizes in metres', () => {
    expect(jpegProblem(clean)).toBeNull();
    expect(jpegProblem(exif)).toContain('metadata');
    const icc = [...'ICC_PROFILE'].map((c) => c.charCodeAt(0)).concat(0, 1, 1);
    expect(jpegProblem(Uint8Array.from([0xff, 0xd8, ...JFIF, ...seg(0xe2, icc), 0xff, 0xda, 0, 2]))).toBeNull();   // Chrome's colour profile
    expect(jpegProblem(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toContain('not a JPEG');
    expect(parsePhotos({ images: [photo()], room: 'studio', known: { width: 4.2, height: 2.5 } })).toEqual({ images: [photo()], room: 'studio', known: { width: 4.2, height: 2.5 } });
    for (const bad of [
      { images: [] }, { images: Array(7).fill(photo()) }, { images: [photo(exif)] }, { images: [{ ...photo(), type: 'image/png' }] },
      { images: [{ ...photo(), name: 'IMG_0001.jpg' }] }, { images: [photo()], gps: [1, 2] }, { images: [photo()], known: { width: -1 } },
    ]) expect(() => parsePhotos(bad)).toThrow();
    const r = parseChatRequest({ provider: 'fake', conversation: 'abcdefgh', message: 'hi', draft: { text: 'x' }, photos: { images: [photo()] } }, ['fake']);
    expect(r.photos?.images.length).toBe(1);
  });
});

describe('the photo rules', () => {
  const sofa = { op: 'item.add', floor: 'main', type: 'sofa', at: [2, 2], size: [2, 0.9, 0.8] };
  test('library furniture, openings and finishes only; no links, files or bindings', () => {
    expect(photoProblems([{ id: 'a', ops: [sofa, { op: 'item.add', floor: 'main', type: 'box', model: 'lib:armchair-oak', at: [1, 1] },
      { op: 'opening.add', wall: 'main.walls[0]', kind: 'door', width: 0.9, centre: 1, door: { hinge: 'start' } },
      { op: 'wall.paint', wall: 'main.walls[1]', side: 'n', material: '#e8e2d6' }, { op: 'room.set', room: 'studio', material: 'oak' }] }])).toEqual([]);
    const one = (op: object) => photoProblems([{ id: 'a', ops: [op] }]);
    expect(one({ ...sofa, entity: 'light.sofa' })[0]).toContain('may not set entity');
    expect(one({ ...sofa, type: 'tree' })[0]).toContain('not an indoor catalogue type');
    expect(one({ op: 'item.add', floor: 'main', type: 'box', model: 'https://example.com/chair.glb' }).join()).toContain('link or file');
    expect(one({ op: 'item.add', floor: 'main', type: 'box', model: 'chair.glb' }).join()).toContain('link or file');
    expect(one({ op: 'opening.add', wall: 'main.walls[0]', kind: 'door', door: { entity: 'binary_sensor.door' } })[0]).toContain('door may not set entity');
    expect(one({ op: 'wall.delete', wall: 'main.walls[0]' })[0]).toContain('not allowed');
    expect(one({ op: 'confirm', id: 'x', quantities: 'all' })[0]).toContain('not allowed');
    expect(one(sofa)).toEqual([]);
    expect(photoProblems([{ id: 'a', ops: [sofa] }], { needGuesses: true })[0]).toContain('not marked guessed');
    expect(() => withPhotoRules({ title: 't', reason: 'r', groups: [{ id: 'a', ops: [{ ...sofa, entity: 'x.y' }] }] })).toThrow(/entity/);
  });

  test('new things are marked guessed, through propose and accept', async () => {
    const dir = await mkdtemp(join(base, 'house-')), house = join(dir, 'house.yaml');
    copyFileSync(FIXTURE, house);
    const input = withPhotoRules({ title: 'From photos', reason: 'test', groups: [
      { id: 'furniture', title: 'Furniture', ops: [sofa] },
      { id: 'openings', title: 'Openings', ops: [{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 1.2, centre: 3, sill: 0.9, head: 2.1 }] }] });
    expect(input.groups[0].ops).toEqual([{ ...sofa, as: 'photo1' }, { op: 'guess', id: '@photo1', quantities: 'all' }]);
    expect(photoProblems(input.groups, { needGuesses: true })).toEqual([]);
    const p = await propose(house, input, revisionOf(DRAFT));
    await acceptProposal(house, p.id, {});
    const text = await readFile(house, 'utf8');
    expect(text).toMatch(/type: sofa.*guessed: all/);
    expect(text).toMatch(/type: window.*guessed: all/);
  });
});

describe('photos reach the agent', () => {
  test('the fake provider proposes from them; the rules stay on for the conversation', async () => {
    const seen: TurnRequest[] = [];
    const fake = createFakeProvider({ delayMs: 0 });
    const spy: Provider = { ...fake, turn: (r, emit) => { seen.push(r); return fake.turn(r, emit); } };
    const s = sessions([spy]);
    const ev = await turn(s, { provider: 'fake', conversation: 'photo-conv1', message: 'propose from these', draft: { text: DRAFT }, photos: { images: [photo(), photo()], room: 'studio', known: { width: 6 } } });
    expect(ev[0]).toMatchObject({ type: 'start', sent: { photos: { count: 2, bytes: clean.length * 2 } } });
    const card = ev.find((e) => e.type === 'proposal');
    expect(card && card.type === 'proposal' && card.proposal.groups[0]!.ops.map((o) => String(o.op))).toEqual(['item.add', 'guess']);
    expect(seen[0]!.images?.length).toBe(2);
    expect(seen[0]!.photoRules).toBe(true);
    expect(seen[0]!.prompt).toContain('[Photos]\n2 photos of a room');
    expect(seen[0]!.prompt).toContain('known (measured by the person): width 6.00 m');
    await turn(s, { provider: 'fake', conversation: 'photo-conv1', message: 'thanks', draft: { text: DRAFT } });
    expect(seen[1]!.images).toBeUndefined();
    expect(seen[1]!.photoRules).toBe(true);
  });

  test('a proposal that breaks the rules is not shown', async () => {
    const fake = createFakeProvider({ delayMs: 0 });   // its rename proposal is not allowed from photos
    const s = sessions([{ ...fake, turn: (r, emit) => fake.turn({ ...r, images: undefined }, emit) }]);
    const ev = await turn(s, { provider: 'fake', conversation: 'photo-conv2', message: 'propose', draft: { text: DRAFT }, photos: { images: [photo()] } });
    expect(ev.some((e) => e.type === 'proposal')).toBe(false);
    expect(ev.map((e) => (e.type === 'text' ? e.delta : '')).join('')).toContain('was set aside');
  });

  test('Claude Code gets them in the message (stream-json on stdin), its MCP server the rules', async () => {
    const bin = join(base, 'claude'), log = join(base, 'claude.log');
    await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_CLAUDE}" "$@"\n`, { mode: 0o755 });
    process.env.FAKE_CLAUDE_LOG = log;
    const s = sessions([createClaudeProvider({ bin, model: 'haiku', killMs: 500 })]);
    expect((await s.info()).providers[0]).toMatchObject({ photos: true });
    const ev = await turn(s, { provider: 'claude', conversation: 'photo-conv3', message: 'plan it', draft: { text: DRAFT }, photos: { images: [photo()] } });
    expect(ev.at(-1)?.type).toBe('done');
    const folder = s.folderOf('photo-conv3')!;
    const call = (await readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.argv[0] !== '--version').at(-1);
    expect(call.argv).toEqual(claudeArgs({ bin, model: 'haiku', mcpConfig: join(folder, 'mcp.json'), images: true }).slice(1));
    const line = JSON.parse(call.stdin);
    expect(line.message.content.map((c: any) => c.type)).toEqual(['image', 'text']);
    expect(line.message.content[0].source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: photo().data });
    expect(line.message.content[1].text).toEndWith('plan it');
    expect(JSON.parse(await readFile(join(folder, 'mcp.json'), 'utf8'))).toEqual(mcpConfig(join(folder, 'house'), undefined, undefined, { ...PHOTO_RULES_ENV }));
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
});
