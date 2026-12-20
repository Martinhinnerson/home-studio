// Building the model in the browser: build() (src/build.ts) when it works, else the editor's
// provisional model (preview-build.ts), which rebuilds only the floors that changed.

import { build } from '../build.ts';
import type { House } from '../core/spec.ts';
import type { SceneNode } from '../geom/scene.ts';
import type { ReadFile } from '../io/contracts.ts';
import { previewBuild } from './preview-build.ts';

export interface Built {
  nodes: SceneNode[];
  engine: 'build' | 'preview';
  changed: Set<string> | null;     // floor ids (and 'site') that changed; null: everything
  error?: string;                  // why build() wasn't used
  ms: number;
}

export class ModelBuilder {
  private cache = new Map<string, { hash: string; node: SceneNode }>();
  private buildBroken = false;

  async build(house: House, readFile: ReadFile): Promise<Built> {
    const t0 = performance.now();
    let error: string | undefined;
    if (!this.buildBroken) {
      try {
        const r = await build(house, { readFile });
        return { nodes: r.nodes, engine: 'build', changed: null, ms: performance.now() - t0 };
      } catch (e) {
        error = (e as Error).message;
        // not wired up yet: don't try again until the page reloads
        if (/not wired up/.test(error)) this.buildBroken = true;
      }
    }
    const before = new Map([...this.cache].map(([k, v]) => [k, v.node]));
    const nodes = previewBuild(house, this.cache);
    const changed = new Set<string>(['site']);
    for (const f of house.floors) if (before.get(f.id) !== this.cache.get(f.id)?.node) changed.add(f.id);
    return { nodes, engine: 'preview', changed, error, ms: performance.now() - t0 };
  }

  reset(): void {
    this.cache.clear();
    this.buildBroken = false;
  }
}
