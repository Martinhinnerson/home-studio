import type { Floor } from '../core/spec.ts';
import { labelObstacles, placePowerLabel } from '../geom/plan-labels.ts';
import { deviceSymbols, DEVICE_SYMBOL_RADIUS, facingPath, GLYPHS } from '../geom/plan-devices.ts';

export { deviceSymbols, DEVICE_SYMBOL_RADIUS } from '../geom/plan-devices.ts';

export function devicesSvg(floor: Floor): string {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const obstacles = deviceSymbols(floor).some(s => s.label) ? labelObstacles(floor) : undefined;
  return `<g class="plan-devices" stroke="#365268" stroke-width=".017" fill="none">${deviceSymbols(floor).map(({ kind, points, label, glyph, marker, facing, uid }) =>
    // a marker is all symbol, so it names itself: a drag moves it (viewport.moveSymbol)
    points.map(([x, y]) => `<g${marker ? ` data-uid="${esc(uid!).replace(/"/g, '&quot;')}"` : ''} transform="translate(${x} ${y})"><circle r="${DEVICE_SYMBOL_RADIUS}" fill="#fff"/><path d="${glyph ?? GLYPHS[kind]}"/>${facing === undefined ? '' : `<path data-facing="${Math.round(facing)}" d="${facingPath(facing)}"/>`}${label ? powerLabel(floor, label, x, y, esc, obstacles) : ''}</g>`).join('')
  ).join('')}</g>`;
}

function powerLabel(floor: Floor, label: string, x: number, y: number, esc: (t: string) => string, obstacles?: ReturnType<typeof labelObstacles>): string {
  const p = placePowerLabel(floor, label, x, y, obstacles);
  return `<text transform="translate(${p.dx} ${p.baseline}) scale(1 -1)" text-anchor="${p.anchor}" font-size="${p.size}" fill="#365268" stroke="none" data-power-label="1">${esc(label)}</text>`;
}
