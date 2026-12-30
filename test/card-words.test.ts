// The viewer's Swedish on a dashboard (#983): the viewer has no dictionary of its own (viewer/i18n.ts), so every word it may
// write must be in the card's i18n/sv.js. Studio's dictionary tells which of the texts in the source are words.
// The card is the sibling integration checkout (HOME_STUDIO_FRONTEND); a card from before #983 is not asked.
import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as studio from '../src/app/lang/sv.ts';

const tail = 'ha-home-studio/custom_components/home_studio/frontend';
const frontend = [process.env.HOME_STUDIO_FRONTEND, join(import.meta.dir, '../..', tail), join(homedir(), 'Projects', tail)].find((d) => d && existsSync(join(d, 'home-studio-live.js')));
const VIEWER = join(import.meta.dir, '../src/viewer');

/** Names of materials and meshes, never written on the screen. */
const NAMES = new Set(['Lawn', 'Slabs', 'Herringbone', 'Gravel', 'Fence', 'Building', 'Map', 'Bed', 'Glass', 'Leaves', 'Hedge']);

test.skipIf(!frontend)('every word of the viewer has Swedish in the card', async () => {
  const card = (await import(join(frontend!, 'i18n/sv.js'))).default as Record<string, string>, sv = Object.values(studio)[0] as Record<string, string>;
  // the network layer is Studio's alone, and the fakes are for tests
  const files = [...readdirSync(VIEWER).filter((f) => f.endsWith('.ts') && !/^(network-|fakes)/.test(f)).map((f) => join(VIEWER, f)), join(VIEWER, '../core/robot-words.ts')];
  const words = new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/'((?:[^'\\\n]|\\.)+)'/g)].map((m) => m[1]!.replace(/\\'/g, "'"))).filter((w) => Object.hasOwn(sv, w) && /^[A-Z{]| /.test(w)));
  for (const c of ['high', 'medium', 'low']) words.add(c + ' confidence');         // put together in problems.ts
  expect(words.size).toBeGreaterThan(60);
  expect(words.has('Bought from the grid') && words.has('Mowing')).toBe(true);
  expect([...words].filter((w) => !Object.hasOwn(card, w) && !NAMES.has(w))).toEqual([]);
});
