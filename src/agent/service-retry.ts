// Asking a model's service again when it could not take a request (#274): a rate limit (429), an overload (529), another
// passing server error or no connection. As https://platform.claude.com/docs/en/api/errors#retries says for code without
// the SDK: follow `x-should-retry` and `retry-after`, back off, and stop after a few tries. The caller throws `Passing`
// only while nothing of the answer has arrived.
import type { ServiceTrouble } from './protocol.ts';
import { AgentFailure } from './provider.ts';

export interface Waiting { why: ServiceTrouble; seconds: number; attempt: number; tries: number }
export interface RetryOptions {
  /** requests in all (default 5) */
  tries?: number;
  /** the longest wait the service may ask for; beyond it the person is told instead (default 60 s) */
  longestMs?: number;
  /** replace waiting and chance (tests) */
  pause?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
}

/** A request that did not get through and may be sent again, after `afterMs` if the service said so. */
export class Passing extends Error {
  constructor(readonly why: ServiceTrouble, readonly failure: AgentFailure, readonly afterMs?: number) { super(failure.message); }
}

/** An error type of the API that can pass. */
export function troubleOf(type: unknown): ServiceTrouble | null {
  if (type === 'overloaded_error') return 'busy';
  if (type === 'rate_limit_error') return 'rate';
  return type === 'api_error' || type === 'timeout_error' ? 'server' : null;
}

/** `retry-after`: seconds, or a date. */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const seconds = Number(value), ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

/** What to throw for an error answer when it is the service's trouble; null for one that is about the request. */
export function passingResponse(status: number, headers: Headers, code: unknown, said: string): Error | null {
  const should = headers.get('x-should-retry');
  const why: ServiceTrouble = status === 429 ? 'rate' : status === 529 || status === 503 ? 'busy' : 'server';
  // the account's monthly spend cap is a 429 too, and stays until access resumes
  if (code === 'enforced_spend_limit_reached') return new AgentFailure('provider_failed', said, { why: 'spend', tries: 1 });
  if (should !== 'true' && !(status === 408 || status === 409 || status === 429 || status >= 500)) return null;
  if (should === 'false') return new AgentFailure('provider_failed', said, { why, tries: 1 });
  return new Passing(why, new AgentFailure('provider_failed', said), retryAfterMs(headers.get('retry-after')));
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
  if (signal.aborted) return fail(signal.reason);
  const stop = () => { clearTimeout(timer); fail(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

/** Runs `request` until it gets through, fails for good, or the tries are used up. Aborting ends a wait at once. */
export async function asked<T>(request: () => Promise<T>, signal: AbortSignal, onWait?: (w: Waiting) => void, opt: RetryOptions = {}): Promise<T> {
  const tries = opt.tries ?? 5, longest = opt.longestMs ?? 60_000, random = opt.random ?? Math.random;
  for (let attempt = 1; ; attempt++) {
    try { return await request(); } catch (e) {
      if (!(e instanceof Passing)) throw e;
      const giveUp = (seconds?: number) => new AgentFailure(e.failure.code, attempt > 1 ? `${e.failure.message} (asked ${attempt} times)` : e.failure.message,
        { why: e.why, tries: attempt, ...(seconds !== undefined ? { seconds } : {}) });
      if (e.afterMs !== undefined && e.afterMs > longest) throw giveUp(Math.ceil(e.afterMs / 1000));
      if (attempt >= tries) throw giveUp(e.afterMs === undefined ? undefined : Math.ceil(e.afterMs / 1000));
      // the service's own time and a little more, or 1, 2, 4, 8 s, each cut by up to half so that many do not return at once
      const ms = e.afterMs !== undefined ? e.afterMs + 250 * random() : Math.min(8_000, 1_000 * 2 ** (attempt - 1)) * (1 - random() / 2);
      onWait?.({ why: e.why, seconds: Math.max(1, Math.ceil(ms / 1000)), attempt: attempt + 1, tries });
      await (opt.pause ?? wait)(ms, signal);
      if (signal.aborted) throw signal.reason;
    }
  }
}
