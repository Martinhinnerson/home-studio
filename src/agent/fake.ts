// The fake provider (#274): scripted, deterministic answers for tests and browser checks; development servers only, and
// only when asked for (HOME_STUDIO_AGENT_FAKE=1 or serveEditor's agent option). It reads the draft itself and, when the
// message says "propose", stores a real proposal against it with the same code as `home-studio propose`.
//   "propose"  renames the first room to "<name> (proposed)"
//   "slow"     streams for about ten seconds, so Stop and timeouts can be tested
//   "fail"     ends with provider_failed
//   photos + "propose"  proposes a sofa from the photos, under the photo rules (#403)
// One-shot tasks (#418) answer with a shelf of the given size; "bad" answers wrongly once and then well, "never" always
// wrongly; "slow" and "fail" as above.
import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { propose } from '../cli/proposal-store.ts';
import { withPhotoRules } from './photos.ts';
import { AgentFailure, toolSummary, type Provider, type ProviderEvent, type TaskTurnRequest, type TaskTurnResult, type TurnRequest, type TurnResult } from './provider.ts';
import type { FurnitureInput } from './task-protocol.ts';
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

export function createFakeProvider(opt: { delayMs?: number } = {}): Provider {
  const delay = opt.delayMs ?? 5;
  return {
    id: 'fake',
    async info() {
      return { id: 'fake', label: 'Test answers', available: true, photos: true, tasks: true, destination: 'Nowhere: scripted answers from this server, for tests', version: '1', note: 'Development only.' };
    },
    async task(req: TaskTurnRequest): Promise<TaskTurnResult> {
      const msg = req.input.text.toLowerCase();
      await pause(delay, req.signal);
      if (msg.includes('fail')) throw new AgentFailure('provider_failed', 'the fake provider was asked to fail');
      if (msg.includes('slow')) await pause(10_000, req.signal);
      const wrong = msg.includes('never') || (msg.includes('bad') && !req.resume);
      return { text: wrong ? '{"name":"Broken"}' : JSON.stringify(fakeShelf(req.input)), session: 'fake-task',
        usage: { inputTokens: 100, outputTokens: 20, costUsd: 0 } };
    },
    async turn(req: TurnRequest, emit: (e: ProviderEvent) => void): Promise<TurnResult> {
      const turn = req.resume?.startsWith('fake-') ? Number(req.resume.slice(5)) + 1 : 1;
      const say = async (s: string) => { await pause(delay, req.signal); emit({ type: 'text', delta: s }); };
      const msg = req.message.toLowerCase();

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
