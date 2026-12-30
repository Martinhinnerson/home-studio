export interface MaterialMeta {
  color: string;
  rough?: number;
  metal?: number;
  /** the role the house's own materials paint it with: frame, fabric, fabric_dark, metal, glass, lamp ... */
  role: string;
  note?: string;
}

/** What a model.ts says about itself; library:build writes the rest (size, licence, roles) into model.json. */
export interface ModelMeta {
  id: string;
  name: string;
  category: string;
  facing: 'n' | 's' | 'e' | 'w';
  copy_of: string;
  measured: boolean;
  source: string;
  author: string;
  materials: Record<string, MaterialMeta>;
  default_materials: Record<string, string>;
  variants?: Record<string, string>;
  // the pieces made with parts.ts (#937) say more:
  /** its Swedish name (src/app/lang/sv.ts has the same) */
  sv?: string;
  /** other words it is looked for by, in both languages */
  words?: string;
  /** the furniture type it is placed as (sofa, chair, table ...); a `box` without */
  type?: string;
  /** how high above the floor it is placed: what hangs on a wall or from a ceiling */
  z?: number;
  /** its symbol in the plan (src/app/plan-models.ts); a dashed box without */
  plan?: string;
  /** how it is mirrored, when build.ts cannot tell from its points */
  mirror?: 'diagonal' | 'handed';
  /** the role `material` paints; a piece with one keeps its own default_materials, not its type's */
  main?: string;
  /** drawn in the file's own colours (a lamp, whose shade glows) */
  keep_materials?: boolean;
  /** where a lamp's light is (#947, src/geom/model-lights.ts): metres from the middle of its box across and deep, up from its base */
  light?: [number, number, number][];
}
