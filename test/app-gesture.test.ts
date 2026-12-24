import { expect, test } from 'bun:test';
import { Gesture, HOLD_PX, MOVE_PX } from '../src/app/gesture.ts';

test('a press that never leaves the threshold is a tap', () => {
  const g = new Gesture('tool', 1, 100, 100, true);
  expect(g.move(103, 102)).toBe(false);
  expect(g.release(101, 100)).toBe('tap');
});

test('one threshold tracks the maximum travel: once a drag, always a drag', () => {
  const g = new Gesture('tool', 1, 0, 0, true);
  expect(g.move(MOVE_PX + 1, 0)).toBe(true);
  expect(g.move(2, 0)).toBe(true);
  expect(g.travel).toBe(MOVE_PX + 1);
  expect(g.dragging).toBe(true);
});

test('a taken drag released at a new position drops; out and back aborts', () => {
  expect(new Gesture('t', 1, 0, 0, true).release(60, 0)).toBe('drop');
  const back = new Gesture('t', 1, 0, 0, true);
  back.move(60, 0);
  expect(back.release(MOVE_PX, 0)).toBe('abort');
  // The release itself counts as travel: a fast flick with no move events still drops.
  expect(new Gesture('t', 1, 0, 0, true).release(0, 40)).toBe('drop');
});

test('a drag the camera had is nothing for the tool, even out and back', () => {
  const g = new Gesture('t', 1, 0, 0, false);
  g.move(60, 0);
  expect(g.release(0, 0)).toBe('none');
  expect(new Gesture('t', 1, 0, 0, false).release(1, 1)).toBe('tap');
});

test('the gesture keeps its owner and the last pointer position', () => {
  const owner = { name: 'walls' };
  const g = new Gesture(owner, 7, 10, 10, false, true);
  g.move(30, 40);
  expect(g.owner).toBe(owner);
  expect([g.id, g.x, g.y, g.touch]).toEqual([7, 30, 40, true]);
});

test('a press with its own threshold: an unsteady click is still a click, and the drop is as precise as before (#483)', () => {
  const g = new Gesture('select', 1, 0, 0, true, false, HOLD_PX.mouse);
  expect(g.move(HOLD_PX.mouse, 0)).toBe(false);
  expect(g.release(HOLD_PX.mouse, 0)).toBe('tap');
  const far = new Gesture('select', 1, 0, 0, true, false, HOLD_PX.mouse);
  expect(far.move(20, 0)).toBe(true);
  expect(far.release(MOVE_PX + 1, 0)).toBe('drop');
  expect(HOLD_PX.touch).toBeGreaterThan(HOLD_PX.mouse);
});
