// A clock that a test moves on by hand, for what happens some seconds after something else (auto-save.ts, after-save.ts).
import type { Clock } from '../src/app/auto-save.ts';

export class FakeClock implements Clock {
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
export const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
