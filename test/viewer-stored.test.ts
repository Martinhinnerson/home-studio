// Browser settings under home-studio-*, with the old house3d-* names still read (src/viewer/stored.ts).
import { describe, expect, test } from 'bun:test';
import { oldKey, readStored, removeStored } from '../src/viewer/stored.ts';
import { deleteDeviceView, loadDeviceViews, saveDeviceView } from '../src/viewer/view-store.ts';

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, keys: () => [...m.keys()].sort() };
};
const view = { id: 'v', camera: { position: [1, 1, 1], target: [0, 0, 0] } } as any;

describe('stored settings', () => {
  test('the old name of a key: only the prefix changes', () => {
    expect(oldKey('home-studio-view:/a|/local/house3d/house.glb|phone')).toBe('house3d-view:/a|/local/house3d/house.glb|phone');
    expect(oldKey('home-studio:ao')).toBe('home-studio:ao');
    expect(oldKey('other')).toBe('other');
  });
  test('new only, old only, both, neither', () => {
    expect(readStored('home-studio-walls', mem({ 'home-studio-walls': 'full' }))).toBe('full');
    expect(readStored('home-studio-walls', mem({ 'house3d-walls': 'cut' }))).toBe('cut');
    expect(readStored('home-studio-walls', mem({ 'home-studio-walls': 'full', 'house3d-walls': 'cut' }))).toBe('full');
    expect(readStored('home-studio-walls', mem())).toBeNull();
  });
  test('a write goes to the new key and wins; the old key stays', () => {
    const s = mem({ 'house3d-smart': 'on' });
    s.setItem('home-studio-smart', 'off');
    expect(readStored('home-studio-smart', s)).toBe('off');
    expect(s.getItem('house3d-smart')).toBe('on');
  });
  test('removing takes both, so the old choice does not come back', () => {
    const s = mem({ 'home-studio-quality': 'low', 'house3d-quality': 'low', 'home-studio-labels': 'off' });
    removeStored('home-studio-quality', s);
    expect(readStored('home-studio-quality', s)).toBeNull();
    expect(s.keys()).toEqual(['home-studio-labels']);
  });
  test('storage that cannot be used throws as before, for the caller to catch', () => {
    const no = () => { throw new Error('SecurityError'); };
    expect(() => readStored('home-studio-smart', { getItem: no })).toThrow('SecurityError');
    expect(() => removeStored('home-studio-smart', { removeItem: no })).toThrow('SecurityError');
    expect(loadDeviceViews({ getItem: no, setItem: no, removeItem: no }, 'a')).toEqual([]);
  });
  test('device views: the old list is read, a save moves to the new key, the last delete leaves nothing', () => {
    const s = mem({ 'house3d-views:a': JSON.stringify([view]) });
    expect(loadDeviceViews(s, 'a').map((v) => v.id)).toEqual(['v']);
    expect(saveDeviceView(s, 'a', { ...view, id: 'w' })).toBe(true);
    expect(loadDeviceViews(s, 'a').map((v) => v.id)).toEqual(['v', 'w']);
    expect(deleteDeviceView(s, 'a', 'w')).toBe(true);
    expect(deleteDeviceView(s, 'a', 'v')).toBe(true);
    expect(loadDeviceViews(s, 'a')).toEqual([]);
    expect(s.keys()).toEqual([]);
  });
  test('a corrupt new value is not replaced by the old one', () => {
    expect(loadDeviceViews(mem({ 'home-studio-views:a': '{nope', 'house3d-views:a': JSON.stringify([view]) }), 'a')).toEqual([]);
  });
});
