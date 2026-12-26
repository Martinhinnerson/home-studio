import { test, expect } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { setSite } from '../src/core/ops/settings.ts';

const base = 'floors:\n  - key: ground\n    walls: []\nsite:\n  plot: [0, 0, 10, 10]\n';

test('site.set context points the house at a neighbours file beside it, and null removes it', () => {
  const d = HouseDocument.parse(base);
  setSite(d, { context: 'context.geojson' });
  expect((d.raw() as any).site.context).toBe('context.geojson');
  setSite(d, { context: null });
  expect((d.raw() as any).site.context).toBeUndefined();
});

test('site.set context refuses paths outside the house folder and other files', () => {
  for (const bad of ['../x.geojson', '/abs/x.geojson', 'https://x/y.geojson', 'x.yaml', 3]) {
    expect(() => setSite(HouseDocument.parse(base), { context: bad })).toThrow();
  }
});
