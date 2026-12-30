// What `#paint` is in a page (package.json "imports"): the paint command is fetched when it is needed (#1004). Call
// `loadPaint()` before a batch that holds one; it is quick, and does nothing the second time.
import { OpError } from '../edit-ops.ts';
import type * as Paint from './paint.ts';

let real: typeof Paint | null = null, asked: Promise<typeof Paint> | null = null;
export const paintReady = (): boolean => !!real;
export function loadPaint(): Promise<Pick<typeof Paint, 'paint' | 'partsOf'>> {
  return asked ??= import('./paint.ts').then((m) => (real = m), (e) => { asked = null; throw e; });
}
/** Nothing before it is here. */
export const partsOf: typeof Paint.partsOf = (...a) => real?.partsOf(...a) ?? [];
/** The command, once it is here; before that it says so and fetches it. */
export const paint: typeof Paint.paint = (...a) => {
  if (real) return real.paint(...a);
  void loadPaint().catch(() => {});
  throw new OpError('Painting is still being loaded. Try again in a moment.', 'op');
};
