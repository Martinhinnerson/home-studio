// The words the drawing sheets write themselves (#718): one language per sheet, decided here. The English text is
// the key, so a sheet in English is written as it always was. The names of things (materials, furniture, door styles)
// come from the caller's `names` translator (src/app/sheet-names.ts), as the exporters do not read the editor's
// dictionary; the materials of the builder's library, which it does not have, are in NAMES_SV. test/sheet-words.test.ts fails on a word of a sheet that has no Swedish. Pure.

import type { ElectricalPoint } from '../core/spec.ts';

export type SheetLang = 'en' | 'sv';
export const SHEET_LANGS: readonly SheetLang[] = ['en', 'sv'];
/** What every exporter takes: the language chosen for the sheet (default the house's), and the names of things in it. */
export interface SheetLanguage {
  language?: SheetLang;
  /** A thing's English name ('Floor tiles', 'Shower') in the sheet's language; as it is when it knows none. */
  names?: (english: string) => string;
}
export interface SheetWords {
  lang: SheetLang;
  /** A sheet's own words, `{name}` filled in. */
  say(english: string, vars?: Record<string, string | number>): string;
  /** The English name of a thing. */
  name(english: string): string;
}

/** The one place a sheet's language is decided: the choice made for it, else the house's language, else English. */
export const sheetLang = (chosen: string | undefined, house?: string): SheetLang => ((chosen ?? house) === 'sv' ? 'sv' : 'en');

/** Swedish by the English text. `…|context` tells two meanings apart; the context is never written. */
export const SHEET_SV: Record<string, string> = {
  // title block
  'House': 'Hus', 'Scale {n}': 'Skala {n}', 'Scales as shown': 'Skala: se varje vy', 'Dimensions in {units}': 'Mått i {units}',
  'feet and inches': 'fot och tum', 'landscape': 'liggande', 'portrait': 'stående',
  'Check measurements on site': 'Kontrollera måtten på plats',
  'Level {z} · height {h}': 'Golvnivå {z} · rumshöjd {h}', 'Sheet {n}': 'Blad {n}',
  'Site plan': 'Situationsplan', 'Electrical|sheet': 'Elritning', 'Demolition plan': 'Rivningsplan', 'Proposed plan': 'Förslagsplan',
  'demolition': 'rivning', 'proposed': 'förslag', 'drawing set': 'ritningar', 'sheets': 'ritningsblad', 'Existing': 'Befintligt',
  'Furnished': 'Möblerad', 'Technical': 'Teknisk', 'Presentation': 'Presentation',
  // on the plan
  'void|plan': 'öppet', 'hatch|plan': 'lucka',
  'headroom {h}': 'takhöjd {h}',
  'To be demolished (dashed, cross-hatched); new work not shown': 'Rivs (streckat, korsskrafferat); nytt visas inte',
  'New (heavy outline, hatched); demolished work not shown': 'Nytt (kraftig linje, skrafferat); rivet visas inte',
  'Proposal, not approved (dashed, pale)': 'Förslag, inte godkänt (streckat, blekt)',
  'Reference: upper floor': 'Referens: våningen ovanför', 'Reference: lower floor': 'Referens: våningen under',
  '{who}: outside the parcel': '{who}: utanför tomten', '{who}: {n} inside setback': '{who}: {n} innanför avståndet till gränsen', 'house': 'huset',
  // sections and elevations
  'Section {name}': 'Sektion {name}', 'ceiling {z}': 'innertak {z}', 'ridge {z}': 'nock {z}',
  'ground slab 150 nominal': 'bottenplatta 150 antagen',
  'left': 'vänster', 'right': 'höger',
  'looking {side}': 'sedd mot {side}',
  'looking towards the top of the plan': 'sedd mot planens övre kant', 'looking towards the bottom of the plan': 'sedd mot planens nedre kant',
  'looking towards the left of the plan': 'sedd mot planens vänstra kant', 'looking towards the right of the plan': 'sedd mot planens högra kant',
  'Chimney': 'Skorsten', 'Fireplace opening': 'Eldstadsöppning',
  'gables not drawn': 'gavelspetsar visas inte', 'curved wall: drawn unrolled along its arc': 'krökt vägg, utvecklad längs bågen',
  'eaves {z}': 'takfot {z}', 'top of roof {z}': 'takets överkant {z}', 'top of parapet {z}': 'sargens överkant {z}', 'not drawn: {what}': 'visas inte: {what}', 'drawn as a box: {what}': 'ritas som en låda: {what}',
  'garden': 'trädgård', 'own models': 'egna modeller', 'outdoor lamps': 'utelampor', 'other buildings': 'andra byggnader',
  'North facade': 'Fasad mot norr', 'Northeast facade': 'Fasad mot nordost', 'East facade': 'Fasad mot öster', 'Southeast facade': 'Fasad mot sydost',
  'South facade': 'Fasad mot söder', 'Southwest facade': 'Fasad mot sydväst', 'West facade': 'Fasad mot väster', 'Northwest facade': 'Fasad mot nordväst',
  'Facade, top side': 'Fasad, övre sidan', 'Facade, bottom side': 'Fasad, nedre sidan', 'Facade, left side': 'Fasad, vänstra sidan', 'Facade, right side': 'Fasad, högra sidan',
  'north wall': 'norra väggen', 'northeast wall': 'nordöstra väggen', 'east wall': 'östra väggen', 'southeast wall': 'sydöstra väggen',
  'south wall': 'södra väggen', 'southwest wall': 'sydvästra väggen', 'west wall': 'västra väggen', 'northwest wall': 'nordvästra väggen',
  'top wall': 'övre väggen', 'bottom wall': 'nedre väggen', 'left wall': 'vänstra väggen', 'right wall': 'högra väggen',
  'sides as on the plan': 'sidor som på planen', 'heights above the floor': 'höjder över golvet',
  'north': 'norr', 'northeast': 'nordost', 'east': 'öster', 'southeast': 'sydost', 'south': 'söder', 'southwest': 'sydväst', 'west': 'väster', 'northwest': 'nordväst',
  // the electrical plan
  'Fuse box': 'Elcentral', 'Symbols': 'Symboler', 'Circuits': 'Grupper', 'luminaire': 'ljuspunkt', 'switch → lamp': 'strömbrytare → lampa',
  '{n} pt': '{n} punkt', '{n} pts': '{n} punkter', '{n} lamp': '{n} lampa', '{n} lamps': '{n} lampor', 'RCD|short': 'JFB',
  'on no circuit: {n} point': 'utan grupp: {n} punkt', 'on no circuit: {n} points': 'utan grupp: {n} punkter', 'No circuits in the house': 'Huset har inga grupper',
  '1-gang switch': 'enkel strömbrytare', '2-gang switch': 'dubbel strömbrytare', 'single outlet': 'enkelt uttag', 'double outlet': 'dubbelt uttag',
  'network point': 'nätverksuttag', 'TV/antenna point': 'TV-/antennuttag', 'sensor': 'sensor', 'thermostat': 'termostat', 'dimmer': 'dimmer',
  'W|window': 'F', 'D|door': 'D',
  'O|outlet': 'U', 'S|switch': 'S', 'S|sensor': 'G', 'D|data': 'D', 'T|tv': 'T', 'T|thermostat': 'T',
  // roles of speakers
  'front': 'fram', 'center': 'center', 'surround': 'surround', 'rear': 'bak', 'subwoofer': 'subwoofer', 'height': 'höjd',
  // the measurement list and schedules
  'Schedules': 'Förteckningar', 'Floor': 'Våning', 'Code': 'Littera', 'What': 'Vad', 'Name': 'Namn',
  'Model width (mm)': 'Bredd i modellen (mm)', 'Model height (mm)': 'Höjd i modellen (mm)', 'Measured width (mm)': 'Uppmätt bredd (mm)', 'Measured height (mm)': 'Uppmätt höjd (mm)',
  'Door': 'Dörr', 'Window': 'Fönster', 'Room': 'Rum',
  'Room schedule': 'Rumsförteckning', 'Finishes schedule': 'Ytskiktsförteckning', 'Opening schedule': 'Dörr- och fönsterförteckning', 'Item schedule': 'Inredningsförteckning',
  'Estimated from the model after SS 21054; not a certified measurement.': 'Uppskattat från modellen enligt SS 21054, inte en certifierad mätning.',
  'Areas|house': 'Areor', 'Building': 'Byggnad', 'Main house': 'Huvudhuset', 'Living area': 'Boarea', 'Secondary area': 'Biarea', 'Footprint|measured': 'Byggnadsarea', 'Gross area|measured': 'Bruttoarea',
  'Area': 'Yta', 'Perimeter': 'Omkrets', 'Ceiling': 'Takhöjd', 'Floor finish': 'Golv', 'Wall finishes': 'Väggar',
  'Material': 'Material', 'Floor|finish': 'Golv', 'Wall|finish': 'Vägg', 'Rooms': 'Rum', 'Floor net|finish': 'Golv netto', 'Ceiling area|finish': 'Innertak', 'Ceiling finish': 'Innertak',
  'Mark': 'Littera', 'Type': 'Typ', 'Style': 'Utförande', 'Width × height': 'Bredd × höjd', 'Sill': 'Bröstning', 'Swing': 'Slagriktning',
  'Model': 'Modell', 'Count': 'Antal', 'Total': 'Summa', 'Opening': 'Öppning', '(no room)': '(inget rum)', '(outdoors)': '(utomhus)',
  '{n} rooms': '{n} rum', '{doors} doors, {windows} windows, {open} open': 'dörrar: {doors}, fönster: {windows}, öppningar: {open}',
  'own style': 'eget utförande', '{style}, changed': '{style}, ändrad',
  '{angle}, into {room}': '{angle}, in mot {room}', 'slides into the wall': 'skjuts in i väggen', 'slides': 'skjutbar', 'slides, on the side of {room}': 'skjuts på sidan mot {room}',
};

/** The builder's materials, by their English name (src/geom/materials.ts), and outdoor things. */
export const NAMES_SV: Record<string, string> = {
  'Wall cut': 'Väggsnitt', 'Trim': 'Listverk', 'Chimney': 'Skorsten', 'Outer door': 'Ytterdörr', 'Inner door': 'Innerdörr', 'Door glass': 'Dörrglas', 'Car glass': 'Bilglas',
  'Door dark': 'Mörk dörr', 'Brick': 'Tegel', 'Panel white': 'Vit panel', 'Boards black': 'Svart träpanel', 'Boards': 'Träpanel', 'Roof tiles': 'Takpannor',
  'Roof metal': 'Takplåt', 'Standing seam': 'Falsad plåt', 'Solar panel': 'Solpanel', 'Garage panel': 'Garageportspanel', 'Wood floor': 'Trägolv', 'Floor tiles': 'Klinker', 'Stone tiles': 'Stenplattor',
  'Wall tiles': 'Kakel', 'Carpet': 'Heltäckningsmatta', 'Grass': 'Gräs', 'Pavers': 'Marksten', 'Asphalt': 'Asfalt', 'Decking': 'Trall', 'Decking grey': 'Grå trall',
  'Timber': 'Virke', 'Lattice': 'Spaljé', 'Leaves light': 'Ljust bladverk', 'Shrub dark': 'Mörk buske', 'Shrub red': 'Röd buske', 'Trunk': 'Stam', 'Conifer': 'Barrträd',
  'Birch bark': 'Björknäver', 'Pine bark': 'Tallbark', 'Pine bark grey': 'Grå tallbark', 'Pine needles': 'Tallbarr', 'Soil': 'Jord', 'Bark mulch': 'Barkmull', 'Stone': 'Sten', 'Pond water': 'Dammvatten', 'Pool tile': 'Poolkakel', 'Oak': 'Ek', 'Walnut': 'Valnöt',
  'White': 'Vit', 'Black': 'Svart', 'Grey': 'Grå', 'Steel': 'Stål', 'Brass': 'Mässing', 'Fabric': 'Tyg', 'Fabric light': 'Ljust tyg', 'Fabric warm': 'Varmt tyg',
  'Bedding': 'Sängkläder', 'Kitchen fronts': 'Köksluckor', 'Worktop': 'Bänkskiva', 'Plant light': 'Ljus växt', 'Pot': 'Kruka', 'Lamp shade': 'Lampskärm', 'Screen': 'Skärm',
  'Porcelain': 'Porslin', 'Room glow': 'Rumsljus',
  'Shed': 'Bod', 'Bush': 'Buske', 'Pool': 'Pool', 'Pergola': 'Pergola', 'Trampoline': 'Studsmatta', 'Mailbox': 'Brevlåda', 'Planter': 'Planteringslåda', 'Parts': 'Byggd av delar',
  'Flowerbed': 'Rabatt', 'Stones': 'Stenar', 'Lamppost': 'Lyktstolpe', 'Bollard': 'Pollare', 'Freezer': 'Frys', 'Dryer': 'Torktumlare',
};


const fill = (s: string, vars?: Record<string, string | number>) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => String(vars[k] ?? m)) : s);

export function sheetWords(o: SheetLanguage, house?: string): SheetWords {
  const lang = sheetLang(o.language, house), table = lang === 'sv' ? SHEET_SV : {} as Record<string, string>;
  return {
    lang,
    say: (english, vars) => fill(table[english] ?? english.replace(/\|[a-z ]+$/, ''), vars),
    name: (english) => {
      const said = o.names?.(english) ?? english;
      return said !== english || lang === 'en' ? said : NAMES_SV[english] ?? table[english] ?? english;
    },
  };
}

/** A point of the electrical plan in words, as core's pointLabel says it. */
export function pointWords(p: Pick<ElectricalPoint, 'type' | 'gang' | 'dimmer' | 'usb' | 'outdoor'>, say: SheetWords['say']): string {
  const base = p.type === 'switch' ? say(`${p.gang}-gang switch`) : p.type === 'outlet' ? say(p.gang === 2 ? 'double outlet' : 'single outlet')
    : p.type === 'data' ? say('network point') : p.type === 'tv' ? say('TV/antenna point') : say(p.type);
  return [base, p.dimmer ? say('dimmer') : '', p.usb ? 'USB' : '', p.outdoor ? 'IP44' : ''].filter(Boolean).join(', ');
}
