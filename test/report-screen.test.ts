// #873: the words of a problem report, and what must not go into a public file.
import { describe, expect, test } from 'bun:test';
import { redact, screenText } from '../src/app/report-screen-logic.ts';

describe('redact', () => {
  test('house names, entity ids, addresses, paths and keys are taken out', () => {
    expect(redact('Saved Test Cottage to /Users/someone/h.yaml', ['Test Cottage'])).toBe('Saved (house) to (path)');
    expect(redact('Linked to light.hall_lamp.')).toBe('Linked to (entity).');
    expect(redact('No answer from http://ha.local:8123/api and 192.168.1.2:8123')).toBe('No answer from (address) and (address)');
    expect(redact(`token ${'a1B2'.repeat(12)}`)).toBe('token (hidden)');
  });
  test('ordinary messages and ids of parts stay', () => {
    expect(redact('soil covers the window on main.walls[3] at 1.2 m')).toBe('soil covers the window on main.walls[3] at 1.2 m');
    expect(redact('  two\n lines ')).toBe('two lines');
  });
});

test('screenText lists what was there, once each', () => {
  const text = screenText({ size: [1440, 900], language: 'en', tab: 'House', tool: 'select', clicked: 'button "Fit" (viewport)',
    messages: ['A warning', 'A warning', 'Linked to sensor.x'], gone: { text: 'Saved', seconds: 4 } });
  expect(text.split('\n')).toEqual(['On the screen:', 'Window 1440 × 900, language en', 'Open tab: House', 'Tool: select', 'Last clicked: button "Fit" (viewport)',
    'Messages and notices:', '- A warning', '- Linked to (entity)', '4 s before: Saved']);
});
