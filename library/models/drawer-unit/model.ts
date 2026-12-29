import { piece, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'drawer-unit', name: 'Drawer unit on wheels', sv: 'Hurts på hjul', category: 'Office', words: 'desk pedestal drawers castors rullhurts lådhurts skrivbord låda', type: 'sideboard', plan: 'chest', paint: { frame: 'white', dark: 'black', metal: 'steel' } },
  (m, p) => {
    cabinet(m, { w: 0.42, d: 0.56, h: 0.52, z: 0.06, columns: [{ cells: [{ is: 'drawer', h: 2 }, { is: 'drawer' }, { is: 'drawer' }] }], body: p.frame, pulls: p.metal });
    for (const x of [-0.16, 0.16]) for (const y of [-0.22, 0.2]) { m.hcyl(x, y, 0.024, 0.024, 0.02, p.dark, 'x', 10); m.cyl(x, y, 0.008, 0.024, 0.06, p.dark, 6); }
  });
