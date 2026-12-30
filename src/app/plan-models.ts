// Plan symbols of the library's own furniture (#937): each piece names its kind in library/models/index.json (`plan`). A
// kind is a built-in type's symbol, or one of those here. A model without one stays a dashed box (plan-items.ts).
// Local coordinates run from (0, 0) at the back left to (w, d) at the front.
import modelIndex from '../../library/models/index.json';
import { libraryFootprint } from '../geom/footprint.ts';

const KINDS = new Map((modelIndex.models as { model: string; plan?: string }[]).filter((m) => m.plan).map((m) => [m.model, m.plan!]));
export const modelPlan = (model: unknown): string | undefined => (typeof model === 'string' ? KINDS.get(model) : undefined);

/** Kinds drawn by a built-in type's symbol (plan-items.ts). */
export const PLAN_AS: Record<string, string> = { sofa: 'sofa', armchair: 'armchair', chair: 'chair', table: 'table', round_table: 'round_table', bed: 'bed', wardrobe: 'wardrobe', bookcase: 'bookcase', plant: 'plant', rug: 'rug', fridge: 'fridge', oven: 'oven', bathtub: 'bathtub', shower: 'shower', toilet: 'toilet', washbasin: 'washbasin', washer: 'washer', tv: 'tv' };

const n = (v: number) => Number(v.toFixed(4));
export function modelSymbol(kind: string, model: string, w: number, d: number): string | undefined {
  const rect = (u = 0, v = 0, a = 1, b = 1, fill = '#faf9f5', r = 0.02) => `<rect x="${n(u * w)}" y="${n(v * d)}" width="${n(a * w)}" height="${n(b * d)}" rx="${r}" fill="${fill}"/>`;
  const oval = (u = 0.5, v = 0.5, a = 0.5, b = 0.5, fill = '#faf9f5') => `<ellipse cx="${n(u * w)}" cy="${n(v * d)}" rx="${n(a * w)}" ry="${n(b * d)}" fill="${fill}"/>`;
  const line = (...p: [number, number][]) => `<path d="M${p.map(([u, v]) => `${n(u * w)} ${n(v * d)}`).join('L')}" fill="none"/>`;
  const wood = '#eadfcc', cloth = '#d9e3dd', white = '#faf9f5';
  switch (kind) {
    // the technical things (#961, #971): a small box says little, so each has its sign
    case 'battery': return rect(0, 0, 1, 1, white, 0.01) + line([0.38, 0.15], [0.38, 0.85]) + line([0.46, 0.3], [0.46, 0.7]) + line([0.54, 0.15], [0.54, 0.85]) + line([0.62, 0.3], [0.62, 0.7]) + line([0.1, 0.5], [0.38, 0.5]) + line([0.62, 0.5], [0.9, 0.5]);
    case 'inverter': return rect(0, 0, 1, 1, white, 0.01) + line([0.1, 0.9], [0.9, 0.1]) + line([0.12, 0.2], [0.4, 0.2]) + line([0.12, 0.38], [0.4, 0.38]) + `<path d="M${n(0.56 * w)} ${n(0.72 * d)}q${n(0.09 * w)} ${n(-0.3 * d)} ${n(0.18 * w)} 0t${n(0.18 * w)} 0" fill="none"/>`;
    case 'meter': return rect(0, 0, 1, 1, white, 0.01) + oval(0.5, 0.5, 0.22, 0.36) + line([0.5, 0.5], [0.62, 0.26]);
    case 'printer': return rect(0, 0, 1, 1, white, 0.02) + rect(0.15, 0.3, 0.7, 0.62, '#e3e3e3', 0.01) + rect(0.02, 0.22, 0.96, 0.1, white, 0.005) + oval(0.5, 0.62, 0.12, 0.12);
    case 'server': return rect(0, 0, 1, 1, white, 0.01) + rect(0.1, 0.1, 0.8, 0.8, 'none', 0.005) + [0.3, 0.5, 0.7].map((v) => line([0.18, v], [0.66, v]) + line([0.74, v], [0.82, v])).join('');
    case 'nas': return rect(0, 0, 1, 1, white, 0.02) + [0.28, 0.5, 0.72].map((u) => line([u, 0.2], [u, 0.85])).join('');
    case 'switchbox': return rect(0, 0, 1, 1, white, 0.005) + [0.15, 0.32, 0.5, 0.68, 0.85].map((u) => rect(u - 0.05, 0.62, 0.1, 0.26, 'none', 0.002)).join('');
    case 'round': return oval(0.5, 0.5, 0.5, 0.5, cloth) + oval(0.5, 0.5, 0.3, 0.3, 'none');
    case 'oval': return oval(0.5, 0.5, 0.5, 0.5, wood) + oval(0.5, 0.5, 0.46, 0.44, 'none');
    case 'stool': return oval(0.5, 0.5, 0.5, 0.5, wood);
    case 'cabinet': return rect(0, 0, 1, 1, wood) + line([0, 0.9], [1, 0.9]) + line([0.5, 0.9], [0.5, 1]);
    case 'chest': return rect(0, 0, 1, 1, wood) + line([0, 0.9], [1, 0.9]);
    case 'shelves': return rect(0, 0, 1, 1, white) + rect(0.06, 0.08, 0.88, 0.84, 'none');
    case 'shelf': return rect(0, 0, 1, 1, wood, 0.005);
    case 'flat': return rect(0, 0, 1, 1, white, 0.005);
    case 'lamp': return oval(0.5, 0.5, 0.5, 0.5, 'none') + line([0.15, 0.15], [0.85, 0.85]) + line([0.15, 0.85], [0.85, 0.15]);
    case 'bench': return rect(0, 0, 1, 1, wood) + line([0, 1 / 3], [1, 1 / 3]) + line([0, 2 / 3], [1, 2 / 3]);
    case 'lounger': return rect(0, 0, 1, 1, wood, 0.04) + rect(0.06, 0.02, 0.88, 0.96, cloth, 0.04) + line([0.06, 0.34], [0.94, 0.34]);
    case 'cot': return rect(0, 0, 1, 1, wood) + rect(0.06, 0.03, 0.88, 0.94, white) + rect(0.18, 0.08, 0.64, 0.16, 'none');
    case 'cooker': return rect(0, 0, 1, 1, white, 0.02) + [[0.28, 0.3], [0.72, 0.3], [0.28, 0.66], [0.72, 0.66]].map(([u, v]) => `<circle cx="${n(u! * w)}" cy="${n(v! * d)}" r="${n(w * 0.13)}" fill="none"/>`).join('') + line([0, 0.92], [1, 0.92]);
    case 'washstand': return rect(0, 0, 1, 1, white) + [0.25, 0.75].map((u) => oval(u, 0.56, 0.17, 0.3, '#e5eeee')).join('');
    case 'bath': return oval(0.5, 0.5, 0.5, 0.5, white) + oval(0.5, 0.5, 0.45, 0.4, '#e5eeee') + oval(0.5, 0.5, 0.02, 0.045, white);
    case 'toilet_wall': return rect(0, 0, 1, 0.24, white, 0.005) + `<path d="M${n(0.17 * w)} ${n(0.24 * d)}V${n(0.6 * d)}C${n(0.17 * w)} ${n(1.12 * d)} ${n(0.83 * w)} ${n(1.12 * d)} ${n(0.83 * w)} ${n(0.6 * d)}V${n(0.24 * d)}Z" fill="${white}"/>` + oval(0.5, 0.62, 0.2, 0.24, '#e5eeee');
    case 'glass': return rect(0, 0, 1, 1, 'none', 0.004) + line([0, 0.97], [1, 0.97]);
    case 'tent': return rect(0, 0, 1, 1, cloth, 0.02) + line([0, 0], [1, 1]) + line([0, 1], [1, 0]);
    case 'rail': return line([0, 0.5], [1, 0.5]) + rect(0, 0, 0.03, 1, white, 0.01) + rect(0.97, 0, 0.03, 1, white, 0.01) + [0.2, 0.35, 0.5, 0.65, 0.8].map((u) => line([u, 0.1], [u, 0.9])).join('');
    case 'rack': return rect(0, 0, 1, 1, white, 0.01) + [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((u) => line([u, 0], [u, 1])).join('');
    case 'board': return `<path d="M0 0H${n(0.75 * w)}Q${n(w)} ${n(0.2 * d)} ${n(w)} ${n(0.5 * d)}Q${n(w)} ${n(0.8 * d)} ${n(0.75 * w)} ${n(d)}H0Z" fill="${cloth}"/>`;
    case 'stand': return oval(0.5, 0.5, 0.5, 0.5, 'none') + line([0.15, 0.15], [0.85, 0.85]) + line([0.15, 0.85], [0.85, 0.15]) + oval(0.5, 0.5, 0.08, 0.08, wood);
    case 'screen': return rect(0, 0.1, 1, 0.14, '#e3e3e3', 0.005) + rect(0.2, 0.62, 0.72, 0.34, white, 0.01);
    case 'rug_round': return oval(0.5, 0.5, 0.5, 0.5, '#eee8df') + oval(0.5, 0.5, 0.46, 0.46, 'none');
    case 'table_two': return rect(0, 0.12, 0.27, 0.76, cloth, 0.02) + rect(0, 0.12, 0.05, 0.76, wood, 0.01) + rect(0.73, 0.12, 0.27, 0.76, cloth, 0.02) + rect(0.95, 0.12, 0.05, 0.76, wood, 0.01) + rect(0.31, 0, 0.38, 1, wood, 0.01);
    case 'picnic': return rect(0, 0.23, 1, 0.54, wood, 0.01) + rect(0, 0, 1, 0.18, wood, 0.01) + rect(0, 0.82, 1, 0.18, wood, 0.01);
    case 'grill': return rect(0, 0.04, 1, 0.88, white, 0.01) + rect(0.24, 0, 0.52, 1, '#e3e3e3', 0.02) + line([0.24, 0.85], [0.76, 0.85]);
    case 'grill_round': return oval(0.5, 0.5, 0.5, 0.5, '#e3e3e3') + [0.35, 0.5, 0.65].map((v) => line([0.12, v], [0.88, v])).join('');
    case 'swing': return line([0, 0], [0, 1]) + line([1, 0], [1, 1]) + line([0, 0.5], [1, 0.5]) + rect(0.12, 0.32, 0.76, 0.42, cloth, 0.03);
    case 'hammock': return `<path d="M${n(0.1 * w)} ${n(d / 2)}Q${n(w / 2)} ${n(-0.35 * d)} ${n(0.9 * w)} ${n(d / 2)}Q${n(w / 2)} ${n(1.35 * d)} ${n(0.1 * w)} ${n(d / 2)}Z" fill="${cloth}"/>` + line([0, 0.5], [0.1, 0.5]) + line([0.9, 0.5], [1, 0.5]) + line([0.3, 0], [0.3, 1]) + line([0.7, 0], [0.7, 1]);
    case 'sandpit': return rect(0, 0, 1, 1, wood) + rect(0.1, 0.1, 0.8, 0.8, '#eee8df');
    case 'tub': { const r = n(Math.min(w, d) / 2); return rect(0.34, 0.86, 0.32, 0.14, wood) + `<circle cx="${n(w / 2)}" cy="${r}" r="${r}" fill="${wood}"/><circle cx="${n(w / 2)}" cy="${r}" r="${n(r * 0.92)}" fill="#e5eeee"/>`; }
    case 'fridge_wide': return rect(0, 0, 1, 1, white, 0.03) + line([0, 0.86], [1, 0.86]) + line([0.55, 0.86], [0.55, 1]) + line([0.3, 0.2], [0.7, 0.66]) + line([0.3, 0.66], [0.7, 0.2]);
    case 'treadmill': return rect(0, 0, 1, 1, white, 0.03) + rect(0.17, 0.25, 0.66, 0.7, '#e3e3e3', 0.01) + line([0, 0.2], [1, 0.2]);
    case 'bike': return rect(0.46, 0, 0.08, 0.38, '#e3e3e3', 0.02) + rect(0.46, 0.62, 0.08, 0.38, '#e3e3e3', 0.02) + line([0.5, 0.2], [0.5, 0.8]) + line([0, 0.68], [0.5, 0.74], [1, 0.68]) + oval(0.5, 0.33, 0.14, 0.08);
    case 'aquarium': return rect(0, 0, 1, 1, white, 0.01) + rect(0.03, 0.07, 0.94, 0.8, '#e5eeee', 0.005) + line([0.1, 0.4], [0.35, 0.4]) + line([0.55, 0.6], [0.85, 0.6]);
    case 'mirror': return rect(0, 0, 1, 1, '#e5eeee', 0.004);
    case 'table-tennis': return rect(0, 0, 1, 1, '#d6e2ea', 0.005) + line([0.5, -0.05], [0.5, 1.05]) + line([0, 0.5], [1, 0.5]);
    case 'pool-table': return rect(0, 0, 1, 1, wood, 0.04) + rect(0.06, 0.1, 0.88, 0.8, '#cfe0d2', 0.02) + [0.06, 0.5, 0.94].flatMap((u) => [0.1, 0.9].map((v) => `<circle cx="${n(u * w)}" cy="${n(v * d)}" r=".05" fill="${white}"/>`)).join('');
    case 'piano': return `<path d="M0 ${n(d)}H${n(w)}V${n(d * 0.62)}C${n(w)} ${n(d * 0.4)} ${n(w * 0.62)} ${n(d * 0.5)} ${n(w * 0.6)} ${n(d * 0.2)}C${n(w * 0.58)} 0 0 0 0 ${n(d * 0.2)}Z" fill="${white}"/>` + line([0.03, 0.88], [0.97, 0.88]);
    case 'parasol': return oval(0.5, 0.5, 0.5, 0.5, 'none') + [0, 1, 2, 3].map((i) => { const a = (i * Math.PI) / 4, c = Math.cos(a) / 2, s = Math.sin(a) / 2; return line([0.5 - c, 0.5 - s], [0.5 + c, 0.5 + s]); }).join('');
    // its own outline from above, as the checks of the room see it (an L-shaped sofa, a chair with its stool)
    case 'model': { const f = libraryFootprint(model)?.boxes ?? []; return f.length ? f.map(([a, b, c, e]) => rect(a, b, c - a, e - b, cloth, 0.03)).join('') : rect(0, 0, 1, 1, cloth, 0.05); }
  }
  return undefined;
}
