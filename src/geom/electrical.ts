// Wall-hosted electrical points in 3D (B9, #232): small plates on the wall face at their mounting height. Each point is
// one node, built in its own frame (x along the wall, y out of the face, z up, origin at the plate's back middle) and
// turned into place, so it sits flat on an angled wall too. extras {role: electrical, uid, src, electrical: type} let
// the editor and viewer select it; its entity (if any) is left to twin.json, so it is not taken for a device.

import { Mesh } from './mesh.ts';
import type { Materials } from './materials.ts';
import type { SceneNode } from './scene.ts';
import type { ElectricalPoint, Floor } from '../core/spec.ts';
import { pointLabel } from '../core/electrical.ts';

const PLATE = 0.086;      // a standard plate, 86 x 86 mm
const DEPTH = 0.01;

export function buildElectrical(floor: Floor, mats: Materials): SceneNode[] {
  const white = mats.get('white'), dark = mats.get('black'), grey = mats.get('grey'), steel = mats.get('steel');
  return (floor.electrical ?? []).map((p) => {
    const m = new Mesh();
    const half = (w: number) => w / 2;
    const plateW = p.gang === 2 && (p.type === 'switch' || p.type === 'outlet') ? 0.152 : PLATE;
    switch (p.type) {
      case 'switch': {
        m.box(-half(plateW), 0, half(plateW), DEPTH, -PLATE / 2, PLATE / 2, white);
        const n = p.gang, rw = plateW / n;
        for (let k = 0; k < n; k++) {                          // a rocker per gang, a dimmer's is a round knob
          const cx = -half(plateW) + rw * (k + 0.5);
          if (p.dimmer) m.box(cx - 0.012, DEPTH, cx + 0.012, DEPTH + 0.016, -0.012, 0.012, grey);
          else m.box(cx - rw * 0.32, DEPTH, cx + rw * 0.32, DEPTH + 0.006, -0.03, 0.03, white);
        }
        break;
      }
      case 'outlet': {
        const outdoor = !!p.outdoor, d = outdoor ? 0.04 : DEPTH;
        m.box(-half(plateW), 0, half(plateW), d, -PLATE / 2, PLATE / 2, outdoor ? grey : white);
        const n = p.gang;
        for (let k = 0; k < n; k++) {                          // each socket: a dark well with two pin holes
          const cx = -half(plateW) + (plateW / n) * (k + 0.5);
          if (outdoor) m.box(cx - 0.032, d, cx + 0.032, d + 0.012, -0.03, 0.035, grey);     // the hinged lid
          else {
            m.box(cx - 0.022, d, cx + 0.022, d + 0.001, -0.022, 0.022, mats.get('#e9e8e4'));
            for (const s of [-1, 1]) m.box(cx + s * 0.0095 - 0.002, d + 0.001, cx + s * 0.0095 + 0.002, d + 0.002, -0.002, 0.002, dark);
          }
        }
        if (p.usb) m.box(-0.008, d, 0.008, d + 0.002, -PLATE / 2 + 0.006, -PLATE / 2 + 0.012, dark);
        break;
      }
      case 'sensor':
        m.box(-0.04, 0, 0.04, 0.012, -0.04, 0.04, white);
        m.box(-0.018, 0.012, 0.018, 0.03, -0.018, 0.018, mats.get('#dcdad3'));             // the lens
        break;
      case 'data':
        m.box(-PLATE / 2, 0, PLATE / 2, DEPTH, -PLATE / 2, PLATE / 2, white);
        for (const s of p.gang === 2 ? [-0.018, 0.018] : [0]) m.box(s - 0.008, DEPTH, s + 0.008, DEPTH + 0.001, -0.007, 0.007, dark);
        break;
      case 'tv':
        m.box(-PLATE / 2, 0, PLATE / 2, DEPTH, -PLATE / 2, PLATE / 2, white);
        m.box(-0.006, DEPTH, 0.006, DEPTH + 0.012, -0.006, 0.006, steel);                  // the coax socket
        break;
      case 'thermostat':
        m.box(-0.045, 0, 0.045, 0.022, -0.045, 0.045, white);
        m.box(-0.03, 0.022, 0.03, 0.023, 0, 0.028, dark);                                  // the display
        break;
    }
    // local +x along the wall's direction (left face) or against it (right face), +y out of the face
    const rot = Math.atan2(-p.normal[0], p.normal[1]) * 180 / Math.PI;
    return {
      name: p.name || `${cap(pointLabel(p))} ${p.id}`,
      mesh: m,
      loc: [p.at[0], p.at[1], floor.z + p.height],
      ...(Math.abs(rot) > 1e-9 ? { rot: Math.round(rot * 1e4) / 1e4 } : {}),
      extras: { role: 'electrical', uid: p.id, src: p.src, electrical: p.type },
    } as SceneNode;
  });
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
