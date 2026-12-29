// Two branches that add the same key to the schema merge without a conflict, and JSON.parse quietly keeps the last one.
import { expect, test } from 'bun:test';
import { parseDocument } from 'yaml';

const repeated = (json: string) => parseDocument(json, { uniqueKeys: true }).errors.map(e => e.message.split('\n')[0]);

test('no key stands twice in the house schema', async () => {
  expect(repeated(await Bun.file(new URL('../schema/house.schema.json', import.meta.url)).text())).toEqual([]);
});

test('a key standing twice is found', () => {
  expect(repeated('{"a": {"b": 1, "b": 2}}')).toHaveLength(1);
});
