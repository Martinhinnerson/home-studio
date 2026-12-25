// The shared page's code as one classic script, three.js and the viewer included (Bun only: the command and the
// editor's local server).
import { resolve } from 'node:path';

let made: Promise<string> | null = null;

export function shareRuntime(): Promise<string> {
  return (made ??= Bun.build({ entrypoints: [resolve(import.meta.dir, 'page.ts')], target: 'browser', format: 'iife', minify: true, sourcemap: 'none' })
    .then(async (r) => {
      if (!r.success) throw new Error(r.logs.map(String).join('\n'));
      return r.outputs[0]!.text();
    })
    .catch((e) => { made = null; throw e; }));
}
