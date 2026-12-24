// CONTRACT (#418). A piece of furniture described as measured parts, small enough to write by hand or by an AI and
// kept as text in the house file: `models: { <id>: ModelSpec }`, used by an item as `model: house:<id>`. Data only:
// nothing in it is run, and it names no file or address. parseModelSpec checks it; src/geom/model-build.ts draws it.
//
// Metres. x is the width, y the depth, z up. The piece stands on z = 0, centred on x = 0, y = 0, and its front
// faces +y (north at rot 0, like the built-in shapes).

export const MODEL_LIMITS = {
  /** parts as written, and after repeat and mirror */
  parts: 80, solids: 400,
  /** a whole piece's side, metres */
  min: 0.01, max: 12,
  materials: 12, points: 64, name: 80, note: 400,
  /** the drawn parts may differ from `size` by this share (at least 2 cm) */
  fit: 0.05,
} as const;

/** What a material is made of: an item's `material`, `frame`, `fabric` … repaint a role (src/geom/furniture-library.ts). */
export const MODEL_ROLES = ['frame', 'frame_dark', 'fabric', 'fabric_dark', 'soft', 'metal', 'soft_metal', 'dark', 'glass', 'plant', 'lamp'] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];
export const MODEL_CATEGORIES = ['Living', 'Dining', 'Office', 'Bedroom', 'Kitchen', 'Bathroom', 'Outdoor', 'Lighting', 'Storage', 'Other'] as const;
export type ModelCategory = (typeof MODEL_CATEGORIES)[number];

export type P2 = [number, number];
export type P3 = [number, number, number];

export interface SpecMaterial { color: string; role: ModelRole; rough?: number; metal?: number }

interface PartBase {
  /** a key of `materials` */
  material: string;
  /** the middle of the part's underside */
  at: P3;
  /** degrees about x, then y, then z, round the part's own middle */
  rot?: P3;
  /** copies `count` times in all, each moved by `step` from the one before */
  repeat?: { count: number; step: P3 };
  /** also on the other side of x = 0, of y = 0, or both (four table legs) */
  mirror?: 'x' | 'y' | 'xy';
}
export type ModelPart = PartBase & (
  /** `round`: the radius of its edges (cushions, mattresses) */
  | { shape: 'box'; size: P3; round?: number }
  /** `size` is the width, depth and height; `top` the top's width as a share of the bottom's (a tapered leg, 0 a cone) */
  | { shape: 'cylinder'; size: P3; top?: number }
  | { shape: 'ellipsoid'; size: P3 }
  /** turned on a lathe: [radius, height] from the bottom up */
  | { shape: 'turned'; profile: P2[] }
  /** an outline pushed out: `plane` is the outline's plane (xy: a table top; xz: a side seen from the front;
   *  yz: a side seen from the side), `thick` its thickness, centred. Points are relative to `at`. */
  | { shape: 'panel'; plane: 'xy' | 'xz' | 'yz'; points: P2[]; thick: number }
);

export interface ModelSpec {
  name: string;
  category: ModelCategory;
  /** width, depth, height */
  size: P3;
  /** what it is, or what was assumed, in a sentence or two */
  note?: string;
  materials: Record<string, SpecMaterial>;
  parts: ModelPart[];
}

/** `model:` of an item that uses the house's own model `id`. */
export const HOUSE_MODEL = 'house:';
export const MODEL_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export type SpecResult = { ok: true; spec: ModelSpec } | { ok: false; problems: string[] };
