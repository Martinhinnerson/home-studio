// #695: the "Look at the real place" links from site.geo.
import { describe, expect, test } from 'bun:test';
import { headingBetween, placeLinks, roadLines } from '../src/core/place-links.ts';
import type { SiteGeo } from '../src/core/geo.ts';

const G: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 0, anchor: [0, 0] };

describe('place links', () => {
  test('urls without a road', () => {
    const l = placeLinks(G);
    expect(l.map((x) => x.id)).toEqual(['google-maps', 'street-view', 'mapillary', 'osm']);
    expect(l[0]!.url).toBe('https://www.google.com/maps/@?api=1&map_action=map&center=59.32507,18.07078&zoom=19&basemap=satellite');
    expect(l[1]!.url).toBe('https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=59.32507,18.07078');
    expect(l[2]!.url).toBe('https://www.mapillary.com/app/?lat=59.32507&lng=18.07078&z=18');
    expect(l[3]!.url).toContain('openstreetmap.org/?mlat=59.32507&mlon=18.07078');
  });
  test('heading looks from the road to the house', () => {
    expect(placeLinks(G, [[[-10, -20], [10, -20]]])[1]!.url).toContain('heading=0');
    expect(headingBetween(G, [20, 0], [0, 0])).toBe(270);
    expect(headingBetween({ ...G, north: 90 }, [20, 0], [0, 0])).toBe(0);
  });
  test('roads are read from the file; missing geo gives nothing', () => {
    expect(roadLines({ features: [{ type: 'road', points: [[0, 0], [1, 1]] }, { type: 'fence', points: [[0, 0], [1, 1]] }, { type: 'street', points: [[0, 0]] }] })).toHaveLength(1);
    expect(placeLinks(null)).toEqual([]);
    expect(placeLinks(undefined)).toEqual([]);
  });
});
