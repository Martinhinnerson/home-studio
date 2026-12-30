// Everyday words and the command Search must list first (#750). Used on the names alone in test/command-search.test.ts
// and on the editor's own list, in both languages, in test/browser/palette.ts. null: nothing in the editor does it
// yet, so no command may be offered; another worker's row for it then belongs here.
export const EN: Record<string, string | null> = {
  roof: 'tool:roof', 'whole walls': 'whole', sun: 'realistic', 'light levels': 'light-levels', lux: 'light-levels', map: 'map', neighbours: 'map',
  export: 'export-model', pdf: 'export-drawing', measure: 'tool:measure', dark: 'theme:dark', units: 'units:m', feet: 'units:ft-in', language: 'language:en',
  versions: 'menu-versions', undo: 'undo', warnings: 'check-house', problems: 'check-house', check: 'check-house', 'design rules': 'design-rules', alternatives: 'menu-alternatives',
  'second house': 'tool:building', 'add building': 'tool:building', 'add floor': 'add-floor', stairs: 'tool:stairs', replace: 'replace', coverage: 'coverage',
  grid: 'grid', layers: 'plan-layers', section: 'tool:section', walk: 'walk', shadows: 'realistic', date: 'sun-date', weather: 'weather:clear', rain: 'weather:rain',
  print: 'export-drawing', share: 'menu-share', settings: 'settings', help: 'help', shortcuts: 'help', hide: 'hide', paint: 'tool:paint',
  'rename house': 'rename-house', 'delete floor': 'floor-delete', 'move floor up': 'floor-up', christmas: 'around-christmas', 'half wall': 'wall:low', 'low wall': 'wall:low', 'knee wall': 'wall:low', 'solid block': 'wall:low', north: 'field:north', 'door width': 'field:door_width', 'window width': 'field:window_width', grade: 'field:grade', 'foundation type': 'field:foundation-type', fuse: 'circuits', position: 'place-on-map', terrain: 'tool:terrain', runoff: 'label:terrain-runoff', schedule: 'export-drawing-set',
  video: 'video', tour: 'tour', 'saved views': 'saved-views', compare: 'menu-alternatives', style: 'menu-styles', styles: 'menu-styles', 'home style': 'menu-styles', 'style version': 'menu-alternatives', render: 'render', 'ceiling height': 'this-floor',
  command: 'search', palette: 'search', furniture: 'tool:furniture', window: 'tool:openings', wifi: 'radio-reach', heat: 'heat-loss', zigbee: 'radio-reach', insulation: 'heat-loss', excavation: 'cut-fill', 'cut and fill': 'cut-fill', studies: 'studies', costs: null,
};
export const SV: Record<string, string | null> = {
  tak: 'tool:roof', 'hela väggar': 'whole', sol: 'realistic', ljusnivåer: 'light-levels', lux: 'light-levels', karta: 'map', grannar: 'map',
  exportera: 'export-model', pdf: 'export-drawing', mät: 'tool:measure', mörkt: 'theme:dark', enheter: 'tool:devices', måttenhet: 'units:m', fot: 'units:ft-in', språk: 'language:en',
  versioner: 'menu-versions', ångra: 'undo', varningar: 'check-house', problem: 'check-house', kontrollera: 'check-house', designregler: 'design-rules', alternativ: 'menu-alternatives',
  'andra huset': 'tool:building', 'lägg till byggnad': 'tool:building', 'lägg till våning': 'add-floor', trappor: 'tool:stairs', 'byt ut': 'replace', täckning: 'coverage',
  rutnät: 'grid', lager: 'plan-layers', snitt: 'tool:section', promenad: 'walk', skuggor: 'realistic', datum: 'sun-date', väder: 'weather:clear', regn: 'weather:rain',
  'skriv ut': 'export-drawing', dela: 'menu-share', inställningar: 'settings', hjälp: 'help', kortkommandon: 'help', dölj: 'hide', måla: 'tool:paint',
  'byt namn på huset': 'rename-house', 'ta bort våning': 'floor-delete', 'flytta våningen ner': 'floor-down', julbelysning: 'around-christmas', halvvägg: 'wall:low', bröstning: 'wall:low', skärmvägg: 'wall:low', 'låg vägg': 'wall:low', 'massivt block': 'wall:low', norr: 'field:north', dörrbredd: 'field:door_width', fönsterbredd: 'field:window_width', marknivå: 'field:grade', säkring: 'circuits', plats: 'place-on-map', terräng: 'tool:terrain', avrinning: 'label:terrain-runoff', förteckning: 'export-drawing-set',
  filma: 'video', rundtur: 'tour', 'sparade vyer': 'saved-views', jämför: 'menu-alternatives', stil: 'menu-styles', stilar: 'menu-styles', hemstil: 'menu-styles', stilversion: 'menu-alternatives', rendering: 'render', takhöjd: 'this-floor',
  kommandon: 'search', palett: 'search', möbler: 'tool:furniture', fönster: 'tool:openings', wifi: 'radio-reach', värme: 'heat-loss', räckvidd: 'radio-reach', värmeförlust: 'heat-loss', schakt: 'cut-fill', gräva: 'cut-fill', studier: 'studies', kostnader: null,
};
