// Modules of an outdoor sofa (#937): 0.8 m square, so that they stand in a row and round a corner.
import { soft, type Mesh, type Paint } from './parts.ts';

export function outdoorSeat(m: Mesh, p: Paint, kind: 'seat' | 'corner' | 'table'): void {
  const q = 0.4, T = 0.06, deck = 0.3;
  for (const x of [-1, 1]) for (const y of [-1, 1]) soft(m, x * (q - T / 2) - T / 2, y * (q - T / 2) - T / 2, 0, x * (q - T / 2) + T / 2, y * (q - T / 2) + T / 2, deck - 0.02, 0.004, p.frame);
  for (const s of [-1, 1]) { m.box(-q + T, s * (q - 0.02) - 0.015, q - T, s * (q - 0.02) + 0.015, deck - 0.1, deck - 0.02, p.frame); m.box(s * (q - 0.02) - 0.015, -q + T, s * (q - 0.02) + 0.015, q - T, deck - 0.1, deck - 0.02, p.frame); }
  for (let i = 0; i < 8; i++) m.box(-q, -q + i * 0.1006, q, -q + i * 0.1006 + 0.0958, deck - 0.02, deck, p.frame);
  if (kind === 'table') return;
  const back = (): void => { for (const x of [-0.37, 0.37]) m.box(x - 0.025, -q + 0.001, x + 0.025, -q + 0.03, deck, 0.66, p.frame); for (const z of [0.37, 0.48, 0.59]) m.box(-q, -q + 0.03, q, -q + 0.05, z, z + 0.08, p.frame); };
  back();
  if (kind === 'corner') {
    m.box(-q + 0.001, 0.345, -q + 0.03, 0.395, deck, 0.66, p.frame); m.box(-q + 0.001, -0.34, -q + 0.03, -0.29, deck, 0.66, p.frame); for (const z of [0.37, 0.48, 0.59]) m.box(-q + 0.03, -q + 0.05, -q + 0.05, q, z, z + 0.08, p.frame);
    soft(m, -q + 0.055, -q + 0.055, deck + 0.002, q - 0.005, q - 0.005, 0.44, 0.03, p.fabric);
    soft(m, -q + 0.2, -q + 0.055, 0.442, q - 0.005, -q + 0.19, 0.8, 0.045, p.fabric); soft(m, -q + 0.055, -q + 0.2, 0.442, -q + 0.19, q - 0.005, 0.8, 0.045, p.fabric);
  } else { soft(m, -q + 0.005, -q + 0.055, deck + 0.002, q - 0.005, q - 0.005, 0.44, 0.03, p.fabric); soft(m, -q + 0.005, -q + 0.055, 0.442, q - 0.005, -q + 0.19, 0.8, 0.045, p.fabric); }
}
