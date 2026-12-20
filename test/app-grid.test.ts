import { test, expect } from 'bun:test';
import { gridLayout, spacingLabel } from '../src/app/grid.ts';

test('viewport grid covers negative and off-centre views at bounded cost', () => {
  for (const scale of [0.00001, 0.005, 0.025, 1, 500]) {
    for (const w of [360, 1024, 8000]) {
      const g = gridLayout(-157.33, 5.2, w, 960, scale);
      expect(g.left * g.step).toBeLessThan(-157.33 - w * scale / 2);
      expect(g.top * g.step).toBeGreaterThan(5.2 + 480 * scale);
      expect(g.right - g.left).toBeLessThanOrEqual(220);
      expect(g.step / scale).toBeGreaterThanOrEqual(15.999);
    }
  }
  expect([0.001, 0.05, 0.5, 1, 10].map(spacingLabel)).toEqual(['1 mm','5 cm','50 cm','1 m','10 m']);
});
