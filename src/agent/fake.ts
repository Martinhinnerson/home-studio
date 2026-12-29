// The fake provider (#274): scripted, deterministic answers for tests and browser checks; development servers only, and
// only when asked for (HOME_STUDIO_AGENT_FAKE=1 or serveEditor's agent option). It reads the draft itself and, when the
// message says "propose", stores a real proposal against it with the same code as `home-studio propose`.
//   "propose"  renames the first room to "<name> (proposed)"
//   "slow"     streams for about ten seconds, so Stop and timeouts can be tested
//   "fail"     ends with provider_failed
//   "busy"     waits once for a service that is busy, then answers; "overloaded" waits and gives up
//   "long"     goes on until the limit per answer, if one was sent
//   a chosen model is named at the end of the answer
//   photos + "propose"  proposes a sofa from the photos, under the photo rules (#403)
// One-shot tasks (#418) answer with a shelf of the given size; "bad" answers wrongly once and then well, "never" always
// wrongly; "slow" and "fail" as above. For #419: a plank floor as the material; a bed, a desk, a chair and a wardrobe
// against the walls as furniture ("crowd": all in one spot); a two-room plan from a sketch ("nomeasure": asks for one).
import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { propose } from '../cli/proposal-store.ts';
import { withPhotoRules } from './photos.ts';
import { AgentFailure, toolSummary, type Provider, type ProviderEvent, type TaskTurnRequest, type TaskTurnResult, type TurnRequest, type TurnResult } from './provider.ts';
import type { FurnishInput, FurnitureInput, MaterialDraft, MaterialInput, Placement, SketchInput, SketchPlan, TaskInput, TaskKind } from './task-protocol.ts';
import type { ModelSpec } from '../core/model-spec.ts';

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
  if (signal.aborted) return fail(signal.reason);
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms);
  const stop = () => { clearTimeout(t); fail(signal.reason); };
  signal.addEventListener('abort', stop, { once: true });
});

/** A plain open shelf unit: two sides, a back and four shelves. */
export function fakeShelf(input: FurnitureInput): ModelSpec {
  const given = input.size ?? {}, base = input.change?.size ?? [0.8, 0.3, 1.2];
  const w = given.width ?? base[0], d = given.depth ?? base[1], h = given.height ?? base[2];
  const t = Math.min(0.02, w / 6, h / 8), round = (n: number) => Math.round(n * 1000) / 1000;
  return {
    name: 'Shelf', category: 'Storage', size: [w, d, h], note: 'A scripted shelf, for tests.',
    materials: { wood: { color: '#a5754a', role: 'frame' } },
    parts: [
      { shape: 'box', material: 'wood', size: [t, d, h], at: [round((w - t) / 2), 0, 0], mirror: 'x' },
      { shape: 'box', material: 'wood', size: [round(w - 2 * t), t, h], at: [0, round((t - d) / 2), 0] },
      { shape: 'box', material: 'wood', size: [round(w - 2 * t), d, t], at: [0, 0, 0], repeat: { count: 4, step: [0, 0, round((h - t) / 3)] } },
    ],
  };
}

export function fakeMaterial(input: MaterialInput): MaterialDraft {
  const was = input.change;
  return { name: was?.name ?? 'Oak planks', color: was && /dark/i.test(input.text) ? '#5a4030' : '#b98a55', pattern: 'wood_floor', scale: was ? 1.5 : 1, rough: 0.6, kind: 'wood', note: 'A scripted material, for tests.' };
}

/** A bed, a desk, its chair and a wardrobe, each against a side of the room's box, where nothing is in the way. */
export function fakeFurnish(input: FurnishInput): { items: Placement[] } {
  const all = input.room.outline.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const gap = 0.15, size = (id: string) => input.room.types.find((t) => t.id === id)?.size;
  const items: Placement[] = [];
  const add = (type: string, rot: number, at: (w: number, d: number) => [number, number]) => {
    const s = size(type);
    if (s) items.push({ type, at: at(s[0], s[1]), rot, size: s });
  };
  add('bed', 0, (w, d) => [x0 + gap + w / 2, y0 + gap + d / 2]);
  add('desk', 180, (w, d) => [x1 - gap - w / 2, y1 - gap - d / 2]);
  add('chair', 0, (w, d) => [x1 - gap - 0.7, y1 - gap - 0.7 - d / 2]);
  add('wardrobe', 90, (w, d) => [x1 - gap - d / 2, y0 + gap + w / 2]);
  if (/crowd/i.test(input.text)) for (const i of items) i.at = [...items[0]!.at];
  return { items };
}

/** A 7 x 4 m house of two rooms; the person's words say the living room is 4 by 4. */
export function fakeSketch(_input: SketchInput): SketchPlan {
  const w = (from: [number, number], to: [number, number], outer = true, read = false) => ({ from, to, outer, read });
  return {
    walls: [w([0, 0], [4, 0], true, true), w([4, 0], [7, 0]), w([7, 0], [7, 4]), w([7, 4], [4, 4]), w([4, 4], [0, 4], true, true), w([0, 4], [0, 0], true, true), w([4, 0], [4, 4], false, true)],
    rooms: [{ name: 'Living room', points: [[0, 0], [4, 0], [4, 4], [0, 4]], read: true }, { name: 'Kitchen', points: [[4, 0], [7, 0], [7, 4], [4, 4]], read: false }],
    openings: [{ wall: 6, kind: 'door', centre: 2, width: 0.9, read: false }, { wall: 0, kind: 'window', centre: 2, width: 1.4, read: false }],
    note: 'A scripted plan, for tests.',
  };
}

function answer(kind: TaskKind, input: TaskInput): unknown {
  if (kind === 'material') return fakeMaterial(input as MaterialInput);
  if (kind === 'furnish') return fakeFurnish(input as FurnishInput);
  if (kind === 'sketch') return /nomeasure/i.test(input.text) ? { needMeasurement: true } : fakeSketch(input as SketchInput);
  return fakeShelf(input as FurnitureInput);
}

export function createFakeProvider(opt: { delayMs?: number } = {}): Provider {
  const delay = opt.delayMs ?? 5;
  return {
    id: 'fake',
    async info() {
      return { id: 'fake', label: 'Test answers', available: true, photos: true, tasks: true, limits: true,
        models: [{ id: 'fake-large', label: 'Fake Large', use: 'most', price: { input: 4, output: 20 }, default: true }, { id: 'fake-small', label: 'Fake Small', use: 'simple' }],
        destination: 'Nowhere: scripted answers from this server, for tests', version: '1', note: 'Development only.' };
    },
    async task(req: TaskTurnRequest): Promise<TaskTurnResult> {
      const msg = req.input.text.toLowerCase();
      await pause(delay, req.signal);
      if (msg.includes('fail')) throw new AgentFailure('provider_failed', 'the fake provider was asked to fail');
      if (msg.includes('slow')) await pause(10_000, req.signal);
      const wrong = msg.includes('never') || (msg.includes('bad') && !req.resume);
      return { text: wrong ? '{"name":"Broken"}' : JSON.stringify(answer(req.kind, req.input)), session: 'fake-task',
        usage: { inputTokens: 100, outputTokens: 20, costUsd: 0 } };
    },
    async turn(req: TurnRequest, emit: (e: ProviderEvent) => void): Promise<TurnResult> {
      const turn = req.resume?.startsWith('fake-') ? Number(req.resume.slice(5)) + 1 : 1;
      const say = async (s: string) => { await pause(delay, req.signal); emit({ type: 'text', delta: s }); };
      const msg = req.message.toLowerCase();

      if (msg.includes('busy') || msg.includes('overloaded')) {
        emit({ type: 'waiting', why: 'busy', seconds: 1, attempt: 2, tries: 2 });
        await pause(1_000, req.signal);
        if (msg.includes('overloaded')) throw new AgentFailure('provider_failed', 'the fake service answered 529: Overloaded (asked 2 times)', { why: 'busy', tries: 2 });
      }
      await say(`Fake answer ${turn}. `);
      emit({ type: 'tool', name: 'inspect', summary: toolSummary('inspect') });
      let raw: any = null;
      try { raw = parseYaml(await readFile(req.house, 'utf8')); } catch { /* reported below */ }
      emit({ type: 'tool_done' });
      const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
      await say(raw ? `The draft has ${floors.length} floor${floors.length === 1 ? '' : 's'}. ` : 'The draft could not be read. ');
      await say(`You wrote ${req.message.length} characters.`);

      if (msg.includes('fail')) throw new AgentFailure('provider_failed', 'the fake provider was asked to fail');
      if (msg.includes('slow')) for (let i = 0; i < 100; i++) { await pause(100, req.signal); emit({ type: 'text', delta: '.' }); }
      if (req.model) await say(` Answered by ${req.model}.`);
      if (msg.includes('long') && req.limit) return { session: `fake-${turn}`, usage: { inputTokens: 100 * turn, outputTokens: 20, costUsd: 0.1 }, limited: true };
      if (req.images?.length) await say(` I got ${req.images.length} photo${req.images.length === 1 ? '' : 's'}.`);
      if (msg.includes('propose') && req.images?.length) {
        const floor = floors.find((f) => f?.id !== undefined);
        emit({ type: 'tool', name: 'proposal', summary: toolSummary('proposal', { action: 'create' }) });
        const p = await propose(req.house, withPhotoRules({
          title: 'Furniture from your photos', reason: 'The fake provider proposes this for tests.', by: 'fake',
          groups: [{ id: 'furniture', title: 'Furniture', ops: [{ op: 'item.add', floor: String(floor?.id ?? 'ground'), type: 'sofa', at: [1.5, 1.5], size: [2, 0.9, 0.8], name: 'Sofa' }] }],
        }), req.revision);
        emit({ type: 'tool_done' });
        await say(` I proposed a sofa (${p.id}).`);
      } else if (msg.includes('propose')) {
        const at = floors.flatMap((f) => (Array.isArray(f?.rooms) ? f.rooms.map((r: any) => ({ floor: f.id, room: r })) : [])).find((x) => x.room?.key || x.room?.id);
        if (!at) await say(' There is no room to rename.');
        else {
          const key = String(at.room.key ?? at.room.id), name = String(at.room.name ?? key);
          emit({ type: 'tool', name: 'proposal', summary: toolSummary('proposal', { action: 'create' }) });
          const p = await propose(req.house, {
            title: `Rename ${name}`, reason: 'The fake provider proposes this for tests.', by: 'fake',
            ops: [{ op: 'room.rename', room: key, ...(at.floor ? { floor: String(at.floor) } : {}), name: `${name} (proposed)` }],
          }, req.revision);
          emit({ type: 'tool_done' });
          await say(` I proposed renaming ${name} (${p.id}).`);
        }
      }
      return { session: `fake-${turn}`, usage: { inputTokens: 100 * turn, outputTokens: 20, costUsd: 0 } };
    },
  };
}
