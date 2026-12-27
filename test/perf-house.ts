// A made-up large house for speed checks (docs/performance.md): two floors with some fifty walls and twenty rooms, a
// sloped plot of 175 by 120 m at a 1 m ground grid with contour lines and spot heights, a lake of many corners, lawns,
// decks with railings (one attached, two of their own), a stair with a railing of its own, a path, and some two hundred
// trees and bushes. Everything is generated from a fixed seed; nothing is anyone's
// house. `bun test/perf-house.ts > house.yaml` writes it; `bun run perf --synthetic` measures the editor on it.

export interface PerfHouseOptions { trees?: number; lake?: number; step?: number; contours?: number; railings?: boolean }

export function perfHouse(o: PerfHouseOptions = {}): string {
  const trees = o.trees ?? 190, lake = o.lake ?? 80, step = o.step ?? 1, contours = o.contours ?? 50, railings = o.railings ?? true;
  let seed = 12345;
  const r = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  const pt = (x: number, y: number) => `[${n(x)}, ${n(y)}]`;
  const out: string[] = ['house: Large made-up house', 'site:', '  grade: 0', '  plot: [-80, -55, 95, 65]', '  terrain:',
    '    corners: [-2.5, -4, 3, 1.5]', `    step: ${step}`, '    tension: 0.35', '    points:'];
  for (let i = 0; i < 14; i++) out.push(`      - {at: ${pt(-70 + r() * 150, -45 + r() * 100)}, h: ${n(-3 + r() * 6)}}`);
  out.push('    lines:');
  for (let i = 0; i < contours; i++) {
    // a contour line: a wavy run across the plot at one height, well away from the house
    const y0 = -50 + (i / contours) * 110, h = -4 + (i / contours) * 7, pts: string[] = [];
    if (Math.abs(y0 - 4) < 14) continue;
    for (let x = -75; x <= 90; x += 15) pts.push(pt(x + r() * 4, y0 + Math.sin(x / 20 + i) * 1.5));
    out.push(`      - {points: [${pts.join(', ')}], h: ${n(h)}}`);
  }
  out.push('  features:');
  const ring = (cx: number, cy: number, rx: number, ry: number, k: number) =>
    Array.from({ length: k }, (_, i) => { const a = (i / k) * Math.PI * 2, d = 0.75 + 0.25 * r(); return pt(cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d); }).join(', ');
  out.push(`    - {id: lake, type: water, name: Lake, points: [${ring(45, -20, 40, 26, lake)}]}`);
  for (let i = 0; i < 5; i++) out.push(`    - {id: lawn-${i + 1}, type: lawn, name: Lawn ${i + 1}, points: [${ring(-50 + i * 14, 38 - i * 3, 6, 5, 9)}]}`);
  out.push(`    - {id: path-1, type: path, name: Path, points: [${[[-30, 20], [-20, 16], [-8, 14], [2, 10.5]].map(([x, y]) => pt(x, y)).join(', ')}], width: 1.2}`);
  out.push(`    - {id: deck-1, type: deck, name: South deck, points: [[2, -5.5], [12, -5.5], [12, -0.2], [2, -0.2]], height: 0.4, material: decking${railings ? ', railing: true' : ''}}`);
  out.push('    - {id: deck-2, type: deck, name: East deck, points: [[16.2, 1], [21, 1], [21, 9], [16.2, 9]], height: 0.4, material: decking}');
  out.push('    - {id: deck-3, type: deck, name: Jetty, points: [[24, -9], [34, -9], [34, -7], [24, -7]], height: 0.3, material: decking}');
  if (railings) {
    // railings of their own (#762): round the east deck and along the jetty, standing on them; one on the stair (#764)
    out.push('    - {id: rail-1, type: railing, name: East deck railing, points: [[16.2, 1], [21, 1], [21, 9], [16.2, 9]], style: glass, on: deck-2}');
    out.push('    - {id: rail-2, type: railing, name: Jetty railing, points: [[24, -9], [34, -9]], style: bars, on: deck-3}');
    out.push('    - {id: rail-3, type: railing, name: Stair railing, stair: stair-1, side: right, style: rail}');
  }
  out.push('  outdoor:');
  for (let i = 0; i < trees; i++) {
    let x = 0, y = 0;
    do { x = -76 + r() * 166; y = -52 + r() * 114; } while ((x > -6 && x < 38 && y > -12 && y < 20) || ((x - 45) / 42) ** 2 + ((y + 20) / 28) ** 2 < 1);
    out.push(`    - {type: ${i % 8 === 7 ? 'bush' : 'tree'}, at: ${pt(x, y)}}`);
  }
  out.push('floors:');
  const floor = (id: string, name: string, z: number, cols: number, rows: number, w: number, d: number, furnish: boolean) => {
    out.push(`  - id: ${id}`, `    name: ${name}`, `    z: ${n(z)}`, '    walls:');
    const X = cols * w, Y = rows * d;
    for (let c = 0; c < cols; c++) {
      out.push(`      - {from: ${pt(c * w, 0)}, to: ${pt((c + 1) * w, 0)}, outer: true, openings: [{type: window, offset: ${n(w / 2 - 0.6)}, width: 1.2}]}`);
      out.push(`      - {from: ${pt((c + 1) * w, Y)}, to: ${pt(c * w, Y)}, outer: true, openings: [{type: window, offset: ${n(w / 2 - 0.6)}, width: 1.2}]}`);
    }
    for (let k = 0; k < rows; k++) {
      out.push(`      - {from: ${pt(X, k * d)}, to: ${pt(X, (k + 1) * d)}, outer: true}`);
      out.push(`      - {from: ${pt(0, (k + 1) * d)}, to: ${pt(0, k * d)}, outer: true}`);
    }
    for (let c = 1; c < cols; c++) for (let k = 0; k < rows; k++)
      out.push(`      - {from: ${pt(c * w, k * d)}, to: ${pt(c * w, (k + 1) * d)}, openings: [{type: door, offset: ${n(d / 2 - 0.45)}, width: 0.9}]}`);
    for (let k = 1; k < rows; k++) for (let c = 0; c < cols; c++)
      out.push(`      - {from: ${pt(c * w, k * d)}, to: ${pt((c + 1) * w, k * d)}}`);
    out.push('    rooms:');
    for (let k = 0; k < rows; k++) for (let c = 0; c < cols; c++)
      out.push(`      - {key: ${id}-${c}-${k}, name: Room ${c + 1}.${k + 1}, rects: [[${n(c * w)}, ${n(k * d)}, ${n((c + 1) * w)}, ${n((k + 1) * d)}]], floor: wood_floor}`);
    if (id === 'basement') out.push('    stairs:', '      - {id: stair-1, rect: [0.6, 0.4, 1.6, 3.0], up: n, rise: 2.6, material: oak}');
    if (!furnish) return;
    out.push('    furniture:');
    for (let k = 0; k < rows; k++) for (let c = 0; c < cols; c++) {
      out.push(`      - {id: table-${c}-${k}, type: table, at: ${pt(c * w + w / 2, k * d + d / 2)}, size: [1.4, 0.8, 0.74]}`);
      out.push(`      - {id: chair-${c}-${k}, type: chair, at: ${pt(c * w + w / 2, k * d + d / 2 - 0.9)}}`);
    }
  };
  floor('basement', 'Basement', -2.6, 3, 1, 5.3, 6, false);
  floor('main', 'Main', 0, 4, 4, 4, 3.2, true);
  return out.join('\n') + '\n';
}

if (import.meta.main) console.log(perfHouse());
