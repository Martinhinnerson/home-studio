// The New house dialog's own logic (#425): it names every template and parameter, reads what is typed within the
// parameter's limits, and says every note of the layout in the editor's words.

import { expect, test } from 'bun:test';
import { PARAM_LABEL, TEMPLATE_TEXT, noteText, readParam } from '../src/app/new-house.ts';
import { planHouse, templates } from '../src/core/templates.ts';

const param = (id: string, name: string) => templates().find((x) => x.id === id)!.params.find((p) => p.name === name)!;

test('every template and parameter has its own words', () => {
  for (const x of templates()) {
    expect(TEMPLATE_TEXT[x.id]).toEqual([x.name, x.description]);
    for (const p of x.params) expect(PARAM_LABEL[p.name]).toBe(p.label);
  }
});

test('a typed value: units, a decimal comma, empty for the default, the limits', () => {
  expect(readParam(param('villa', 'width'), '12,5 m')).toEqual({ ok: true, value: 12.5 });
  expect(readParam(param('villa', 'width'), ' ')).toEqual({ ok: true, value: undefined });
  expect(readParam(param('villa', 'plot_width'), '80')).toEqual({ ok: true, value: 80 });
  for (const [name, text] of [['width', '60'], ['width', '5000'], ['width', 'wide'], ['bedrooms', '1.5'], ['pitch', '90']]) {
    expect(readParam(param('villa', name!), text!).ok).toBe(false);
  }
});

test('the notes of a house that had to change are all understood', () => {
  const cases: [string, Record<string, number>][] = [
    ['two-storey', { depth: 6 }], ['villa', { depth: 6, width: 6, bedrooms: 8 }], ['garage', { plot_width: 12, plot_depth: 12 }],
    ['villa', { width: 20, plot_width: 12, plot_depth: 12 }],
  ];
  const notes = cases.flatMap(([id, values]) => planHouse(id, values).notes);
  expect(notes.length).toBeGreaterThan(3);
  for (const n of notes) expect(noteText(n)).not.toBeNull();
});
