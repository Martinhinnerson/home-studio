// The fake provider (#274): scripted, deterministic answers for tests and browser checks; development servers only, and
// only when asked for (HOME_STUDIO_AGENT_FAKE=1 or serveEditor's agent option). It reads the draft itself and, when the
// message says "propose", stores a real proposal against it with the same code as `home-studio propose`.
//   "propose"  renames the first room to "<name> (proposed)"
//   "slow"     streams for about ten seconds, so Stop and timeouts can be tested
//   "fail"     ends with provider_failed
import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { propose } from '../cli/proposal-store.ts';
import { AgentFailure, toolSummary, type Provider, type ProviderEvent, type TurnRequest, type TurnResult } from './provider.ts';

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
  if (signal.aborted) return fail(signal.reason);
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms);
  const stop = () => { clearTimeout(t); fail(signal.reason); };
  signal.addEventListener('abort', stop, { once: true });
});

export function createFakeProvider(opt: { delayMs?: number } = {}): Provider {
  const delay = opt.delayMs ?? 5;
  return {
    id: 'fake',
    async info() {
      return { id: 'fake', label: 'Test answers', available: true, destination: 'Nowhere: scripted answers from this server, for tests', version: '1', note: 'Development only.' };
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
      if (msg.includes('propose')) {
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
