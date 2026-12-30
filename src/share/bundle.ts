// The shared page's code as one classic script, three.js and the viewer included (Bun only: the command and the
// editor's local server).
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

/** A shared house has no Home Assistant, so no robot is ever heard: the readers of their integrations stay out of the file. */
const noRobots: Bun.BunPlugin = {
  name: 'no-robots',
  setup(b) {
    b.onLoad({ filter: /[\\/]robot-adapters[\\/]watch\.ts$/ }, () => ({ loader: 'ts',
      contents: 'export class RobotWatch { hear() {} async backfill() { return false; } tracks() { return []; } }' }));
  },
};

let made: Promise<string> | null = null;

export function shareRuntime(): Promise<string> {
  return (made ??= Bun.build({ entrypoints: [resolve(import.meta.dir, 'page.ts')], target: 'browser', format: 'iife', minify: true, sourcemap: 'none', plugins: [noRobots] })
    .then(async (r) => {
      if (!r.success) throw new Error(r.logs.map(String).join('\n'));
      return r.outputs[0]!.text();
    })
    .catch((e) => { made = null; throw e; }));
}

/** The same code as the editor and view.html fetch it (packed.ts). */
export const packedRuntime = async (): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(gzipSync(await shareRuntime(), { level: 9 }));
