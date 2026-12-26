import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { schedules, toCsv, toHtml } from '../src/core/schedules.ts';

const HOUSE = `house: Test <House>
floors:
  - id: main
    name: Ground
    z: 0
    height: 2.5
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0], outer: true, finish: {n: plaster}, openings: [{id: door1, type: door, offset: 1, width: 1, confirmed: [width]}, {type: window, offset: 3, width: 1.2, sill: 0.9, head: 2.1}]}
      - {id: w-e, from: [6, 0], to: [6, 4], outer: true}
      - {id: w-n, from: [6, 4], to: [0, 4], outer: true}
      - {id: w-w, from: [0, 4], to: [0, 0], outer: true}
      - {id: w-mid, from: [3, 0], to: [3, 4], confirmed: [length, height]}
    rooms:
      - {key: a, name: Hall, rects: [[0, 0, 3, 4]], floor: wood_floor, confirmed: [area]}
      - {key: b, name: Studio, rects: [[3, 0, 6, 4]], floor: wood_floor}
    furniture:
      - {id: c1, type: box, name: Cabinet, at: [1, 2], size: [1, 0.6, 0.8]}
      - {id: c2, type: box, name: Cabinet 2, at: [5, 2], size: [1, 0.6, 0.8]}
`;
const h = loadHouse(HOUSE, { lenient: true });
const [rooms, finishes, openings, items] = schedules(h.document.raw(), h.house);
const col = (s: any, label: string) => s.columns.findIndex((c: any) => c.label === label);

describe('schedules', () => {
  test('rooms: area, perimeter, ceiling and marks', () => {
    expect(rooms.rows).toHaveLength(2);
    const hall = rooms.rows[0];
    // inside the walls (#712): 3 m less half of the 0.3 m outer wall and of the 0.12 m one, by 4 m less 0.3
    expect(hall[col(rooms, 'Area m²')]).toEqual({ v: 10.32, mark: 'confirmed' });
    expect(hall[col(rooms, 'Perimeter m')].v).toBe(12.98);
    expect(hall[col(rooms, 'Ceiling m')].v).toBe(2.5);
    expect(rooms.totals![col(rooms, 'Area m²')].v).toBe(20.65);
  });
  test('finishes: wall m² is net of openings', () => {
    const floor = finishes.rows.find((r) => r[0].v === 'wood_floor')!;
    expect(floor[col(finishes, 'Floor m²')].v).toBe(20.65);
    const walls = finishes.rows.reduce((s, r) => s + (Number(r[col(finishes, 'Wall m²')].v) || 0), 0);
    // inside, each room is 2.79 x 3.7 m: 25.96 m of faces x 2.5, less the door and the window (the middle wall stands
    // over the window's first 6 cm); the faces are sampled every 5 cm
    const door = 1 * h.house.floors[0].door_height, win = 1.14 * 1.2;
    expect(walls).toBeCloseTo(2 * 2 * (2.8 + 3.7) * 2.5 - door - win, 1);
  });
  test('openings: size, sill, rooms and swing', () => {
    expect(openings.rows).toHaveLength(2);
    const d = openings.rows.find((r) => r[0].v === 'door1')!;
    expect(d[col(openings, 'Type')].v).toBe('door');
    expect(d[col(openings, 'Width × height m')].mark).toBeUndefined();
    expect(d[col(openings, 'Rooms')].v).toBe('Hall');
    expect(String(d[col(openings, 'Swing')].v)).toContain('into');
  });
  test('items: counted per type with rooms', () => {
    expect(items.rows).toHaveLength(1);
    expect(items.rows[0][col(items, 'Count')].v).toBe(2);
    expect(items.rows[0][col(items, 'Rooms')].v).toBe('Hall, Studio');
  });
  test('csv and html', () => {
    const list = [rooms, items];
    expect(toCsv(list).split('\n')[0]).toStartWith('schedule,Floor');
    expect(toCsv([rooms]).split('\n')[1]).toContain('Area m²=✓');
    const html = toHtml(list, 'Test <House>', '2026-01-02');
    expect(html).toContain('Test &lt;House&gt;');
    expect(html).toContain('@page { size: A4');
    expect(html).toContain('2026-01-02');
  });
});
