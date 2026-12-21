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
}
