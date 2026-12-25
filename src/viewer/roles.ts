// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// What an object of the model is (its role) and what its material is.

// the model's walls and façade (the builder's English names, or older Swedish ones), for game mode's walkable map
// What an object is. The builder writes it into the model (glTF extras `role`): walls (the walls
// below the cut), wall_upper, facade, window, door, trim, stairs, floor, ground_item. Older models
// have no roles; there the object's name says it (Swedish or English).
const NAME_ROLES = [
  [/^((Käll?ar)?[Tt]rappa|Stairs|Basement stairs)/, 'stairs'],
  [/^(Vägg.övre|Wall upper)/, 'wall_upper'],
  [/^(Väggar|Trappväggar|Badrum glasvägg|Walls|Stair walls|Glass wall)/, 'walls'],
  [/^(Fasad|Facade)/, 'facade'],
  [/^(Fönster|Källarfönster|Window|Basement window)/, 'window'],
  [/^(Dörr|Ytterdörr|Innerdörr|Door)/, 'door'],
  [/^(Lister|Trim)/, 'trim'],
];
let namesSayRole = true;                             // false once a model with roles is loaded
export function roleOf(o) {
  if (o.userData.role) return o.userData.role;
  if (!namesSayRole) return null;
  const n = (o.name || '').replace(/_/g, ' ');
  for (const [re, r] of NAME_ROLES) if (re.test(n)) return r;
  return null;
}
export const WALL_ROLES = new Set(['walls', 'wall_upper', 'facade']);              // walls you can tap to keep, and that block the figure
export const CUT_ROLES = new Set([...WALL_ROLES, 'window', 'door', 'trim']);       // lowered with the cutaway

/** Whether a part of the outside (façade, roofs) stands round a floor view with whole walls: the façade and
 *  its windows, not the roofs, nor a dormer's walls and window, which sit in the roof and stood in the rooms
 *  as dark fins once the roof round them was gone (#680). */
export const showsWithFloor = (o) => ['window', 'facade'].includes(roleOf(o)) && !(o.userData && o.userData.dormer);

/** Whether the model's names say the roles: only where none of its objects carries one. Set as a model is read. */
export function setNamesSayRole(v) { namesSayRole = v; }

export const isGlass = (m) => !!(m.userData && m.userData.glass) || m.name === 'Glas' || m.name === 'Glass';
export const isScreen = (m) => !!(m.userData && m.userData.screen) || /^(Skärm|Screen)/.test(m.name);
