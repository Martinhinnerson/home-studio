import { test, expect } from 'bun:test';
import { gridSpacing, spacingLabel, MetricGrid } from '../src/app/grid.ts';

test('the status bar shows the finest grid line that is far enough apart on the screen', () => {
  // 1 cm per pixel (a close plan): a 5 cm snap step is 5 px apart, so the 50 cm lines are the finest drawn.
  expect(gridSpacing(0.05, 0.01)).toBe(0.5);
  // zoomed in to 2 mm per pixel the snap step itself is drawn
  expect(gridSpacing(0.05, 0.002)).toBe(0.05);
  expect(gridSpacing(0.1, 0.01)).toBe(0.5);
  expect(gridSpacing(1, 0.01)).toBe(0.5);
  // zoomed out the metres give way to 10 m, then 100 m lines, and never past 100 m
  expect(gridSpacing(0.05, 0.05)).toBe(1);
  expect(gridSpacing(0.05, 0.5)).toBe(10);
  expect(gridSpacing(0.05, 5)).toBe(100);
  expect(gridSpacing(0.05, 500)).toBe(100);
  expect([0.001, 0.05, 0.5, 1, 10].map(spacingLabel)).toEqual(['1 mm','5 cm','50 cm','1 m','10 m']);
});

test('the grid plane is placed and scaled over the view, reports spacing only when it changes', () => {
  const g = new MetricGrid();
  const o = { centre: [3, 4] as [number, number], half: 20, z: 2.7 + 0.012, step: 0.05, mpp: 0.01, fade: false };
  expect(g.update(true, o)).toBe(0.5);
  expect(g.update(true, o)).toBeUndefined();
  expect(g.mesh.visible).toBe(true);
  expect(g.mesh.position.toArray()).toEqual([3, 4, 2.712]);
  expect(g.mesh.scale.x).toBe(40);
  expect(g.mesh.material.depthTest).toBe(false);          // the plan: over everything
  expect(g.mesh.material.uniforms.uFade.value.z).toBe(0);
  expect(g.update(true, { ...o, fade: true, mpp: 0.05 })).toBe(1);
  expect(g.mesh.material.depthTest).toBe(true);           // 3D: furniture hides the lines
  expect(g.mesh.material.uniforms.uFade.value.z).toBe(20);
  expect(g.update(false, o)).toBeNull();
  expect(g.mesh.visible).toBe(false);
  g.dispose();
});
