// One field over several things (#216): what they write for a key, as the field shows it. Pure.
import type { Summary } from '../core/inherit.ts';

/** `written`: each thing's own value, undefined when it writes none. */
export function sharedValue(written: readonly unknown[]): Pick<Summary, 'set' | 'mixed'> & { value: unknown } {
  const set = written.filter((v) => v !== undefined).length;
  return {
    set: !set ? 'none' : set === written.length ? 'all' : 'some',
    mixed: written.some((v) => JSON.stringify(v) !== JSON.stringify(written[0])),
    value: written[0],
  };
}
