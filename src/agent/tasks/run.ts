// Runs one task (#418): read the link, ask, check the answer, ask again with what was wrong. Nothing here logs what was
// sent or answered. The slot (sessions.ts) is released whatever happens, which removes the folder and the transcript.
import { LinkFailure, readLink, type LinkPage } from '../link.ts';
import { AgentFailure, type Provider, type TaskTurnResult } from '../provider.ts';
import type { TaskSlot } from '../sessions.ts';
import { TASK_LIMITS, type TaskEvent, type TaskRequest } from '../task-protocol.ts';
import { checkOf, TASKS, type TaskDeps } from './index.ts';

type Usage = NonNullable<TaskTurnResult['usage']>;

export async function runTask(deps: TaskDeps, provider: Provider, req: TaskRequest, slot: TaskSlot, emit: (e: TaskEvent) => void, signal: AbortSignal): Promise<void> {
  const ac = new AbortController();
  const stopped = () => ac.abort(new AgentFailure('provider_failed', 'stopped'));
  if (signal.aborted) stopped(); else signal.addEventListener('abort', stopped, { once: true });
  const closed = () => ac.abort(slot.signal.reason);
  if (slot.signal.aborted) closed(); else slot.signal.addEventListener('abort', closed, { once: true });
  const alive = () => { if (ac.signal.aborted) throw ac.signal.reason; };
  try {
    const task = TASKS[req.kind], input = req.input as Parameters<typeof task.check>[1];
    const about = await provider.info();
    if (!about.available) throw new AgentFailure('unavailable', `${provider.id} is not available on this computer`);
    if (!about.tasks || !provider.task) throw new AgentFailure('unavailable', `${about.label} cannot do this yet: choose Claude Code`);
    alive();

    let page: LinkPage | undefined;
    const link = 'link' in input ? input.link : undefined;
    if (link) {
      emit({ type: 'step', step: 'reading_link' });
      try {
        page = await readLink(link, ac.signal, deps.link);
        emit({ type: 'link', title: page.title, picture: !!page.picture, ...(page.note ? { note: page.note } : {}) });
      } catch (e) {
        alive();
        const why = e instanceof LinkFailure ? e.message : 'The link could not be read.';
        if (!input.text.trim() && !input.photos?.length) {
          emit({ type: 'error', code: 'link_failed', message: `${why} Add a picture of it, or describe it with its sizes.` });
          return;
        }
        emit({ type: 'link', title: '', picture: false, note: `${why} Going on without the link, with what you wrote and attached; a picture or the sizes would help.` });
      }
      alive();
    }

    const first = task.build(input, page);
    let prompt = first.prompt, images = first.images, resume: string | undefined, usage: Usage | undefined;
    for (let attempt = 0; ; attempt++) {
      emit({ type: 'step', step: attempt ? 'fixing' : 'asking' });
      const answer = await ask(deps.turnMs, ac.signal, (turn) => provider.task!({
        folder: slot.folder, systemPrompt: task.system, prompt, ...(images.length ? { images } : {}), ...(resume ? { resume } : {}), signal: turn, kind: req.kind, input,
      }));
      alive();
      if (answer.usage) {
        const u = answer.usage, cost = usage?.costUsd !== undefined || u.costUsd !== undefined ? (usage?.costUsd ?? 0) + (u.costUsd ?? 0) : undefined;
        usage = { inputTokens: (usage?.inputTokens ?? 0) + u.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + u.outputTokens, ...(cost !== undefined ? { costUsd: cost } : {}) };
      }
      emit({ type: 'step', step: 'checking' });
      const checked = task.check(answer.text, input, checkOf(deps), attempt >= TASK_LIMITS.retries);
      if (checked.ok) {
        emit(checked.result);
        emit({ type: 'done', ...(usage ? { usage } : {}) });
        return;
      }
      if (attempt >= TASK_LIMITS.retries) {
        throw new AgentFailure('provider_failed', `The answer was still not usable after ${attempt + 1} tries (${checked.problems.slice(0, 3).join('; ')}). Try describing it differently.`);
      }
      // in the same session the question and pictures are already known; without one they are sent again
      resume = answer.session;
      prompt = resume ? task.again(checked.problems) : `${first.prompt}\n\n${task.again(checked.problems)}`;
      images = resume ? [] : first.images;
    }
  } catch (e) {
    const f = ac.signal.aborted && ac.signal.reason instanceof AgentFailure ? ac.signal.reason : e;
    emit(f instanceof AgentFailure ? { type: 'error', code: f.code, message: f.message }
      : { type: 'error', code: 'provider_failed', message: `the request failed: ${String((f as Error)?.message ?? f).split('\n')[0]!.slice(0, 200)}` });
  } finally {
    signal.removeEventListener('abort', stopped);
    slot.signal.removeEventListener('abort', closed);
    await slot.release().catch(() => {});
  }
}

/** One answer, with its own time limit; aborting ends the provider's process. */
async function ask(ms: number, signal: AbortSignal, run: (turn: AbortSignal) => Promise<TaskTurnResult>): Promise<TaskTurnResult> {
  const turn = new AbortController();
  const stop = () => turn.abort(signal.reason);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => turn.abort(new AgentFailure('timeout', `no answer within ${Math.round(ms / 1000)} s`)), ms);
  try {
    return await run(turn.signal);
  } catch (e) {
    throw turn.signal.aborted ? turn.signal.reason : e;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
