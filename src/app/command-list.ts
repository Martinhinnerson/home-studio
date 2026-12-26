// The editor's commands for the Ctrl/⌘+K box (#217, #364): one list, built when the box asks. Nothing is done here
// a second way: a command presses the button, box or menu entry that already does it, or calls the same function
// (the selection's actions are the canvas menu's and the Selection menu's own). Names come from those controls, the
// other names to search by (English and Swedish, never shown) from here, and shortcuts from shortcuts.ts.
// Ranking and the pinned and recent lists: command-search.ts.
import { REPLACE_WHAT } from './replace-item.ts';
import { manyBuildings } from './building-floors.ts';
import { buildingName } from './building-view.ts';
import type { Searchable } from './command-search.ts';
import type { ContextMenu } from './context-menu.ts';
import type { Editor } from './editor.ts';
import * as actions from './selection-actions.ts';
import type { SelectionBar } from './selection-bar.ts';
import { exitRoom } from './room-view.ts';
import { keyText, toggleHelp } from './shortcuts.ts';
import { bringInHeights } from './heights-import.ts';
import { hasTerrain, suggestRetaining } from './tool-retaining.ts';
import { msg, t } from './i18n.ts';

export interface Command extends Searchable {
  id: string;
  group: string;
  key?: string;
  /** false: it did not do anything */
  run: () => unknown;
}

export interface CommandDeps {
  ed: Editor;
  tool: () => string;
  setSite: () => void;
  setRoof: () => void;
  setFloor: (i: number) => void;
  setTool: (name: string) => void;
  fit: () => void;
  clipboard: (key: 'c' | 'v') => unknown;
  canPaste: () => boolean;
  showMissing: () => void;
  automations: () => void;
  context: ContextMenu;
  selectionBar: SelectionBar;
}

/** Other names by command id: English and Swedish, '|' between names. */
export const WORDS: Record<string, string> = {
  'tool:select': 'select move turn|select tool|pointer|markeraverktyget|markera flytta vrid|välj',
  'tool:walls': 'walls|draw wall|väggar|rita vägg',
  'tool:openings': 'doors windows|add door|add window|dörrar fönster|öppningar',
  'tool:rooms': 'rooms|draw room|rum|rita rum',
  'tool:stairs': 'stairs|floor opening|void|hatch|trappa trappor|bjälklagsöppning|lucka',
  'tool:furniture': 'furniture|library|möbler|möbelbibliotek',
  'tool:devices': 'devices|lamps|sensors|enheter|lampor|sensorer',
  'tool:roof': 'roof|dormer|chimney|tak|takkupa|skorsten',
  'tool:paint': 'paint|colour|color|material|måla|färg',
  'tool:dimension': 'dimension|annotation|mått|måttsätt',
  'tool:underlay': 'underlay|trace plan image|trace walls|scan|spåra väggar|underlag|planritning bild',
  'tool:guides': 'guides|helper lines|hjälplinjer',
  'tool:section': 'section line|cut|sektion|snittlinje',
  'tool:hidden': 'in the walls|hidden wire pipe stud drain|i väggarna|dolda ledningar rör reglar',
  'tool:measure': 'measure|distance|ruler|mät|avstånd|linjal',
  'tool:paths': 'paths roads|drive|gångar vägar|uppfart',
  'tool:areas': 'areas|lawn|deck|pond|ytor|gräsmatta|trädäck|damm',
  'tool:fences': 'fences hedges|gate|staket häckar|grind',
  'tool:building': 'building|add building house cottage garage shed outbuilding template|byggnad|lägg till byggnad hus stuga garage förråd mall',
  'tool:planting': 'planting|trees shrubs|växter|plantera|träd buskar',
  'tool:parcel': 'property line|plot boundary parcel setback|tomtgräns|fastighet tomt avstånd till gräns',
  'tool:terrain': 'terrain|ground level|terräng|marknivå',
  'ground-heights': 'terrain import|elevation survey|contour lines|geotiff asc|importera terräng|höjddata|höjdkurvor|markhöjder',
  'suggest-retaining': 'suggest retaining walls|steep ground|slope|föreslå stödmurar|stödmur|brant mark|slänt',
  'view:floor': '3d view|3d vy|tredimensionell',
  'view:plan': 'plan view|2d|planvy|ritning',
  render: 'render|preview dashboard|rendera|förhandsvisa',
  site: 'site|garden|plot|tomt|trädgård',
  roof: 'roof level|taknivå|tak',
  fit: 'fit floor|zoom to fit|frame|anpassa|visa hela planet',
  'fit-house': 'fit whole house|home|anpassa hela huset',
  'zoom-in': 'zoom in|zooma in',
  'zoom-out': 'zoom out|zooma ut',
  'look-back': 'back|previous selection|bakåt|föregående',
  'look-forward': 'forward|framåt|nästa',
  'camera-back': 'camera back|previous view|undo view|kamera bakåt|föregående vy',
  'camera-forward': 'camera forward|next view|kamera framåt|nästa vy',
  'saved-views': 'saved views|camera|sparade vyer|kamera',
  whole: 'whole walls|full height walls|hela väggar',
  xray: 'x-ray|xray|see through walls|röntgen|se genom väggar',
  'auto-half-walls': 'auto half walls|cutaway|halva väggar',
  surroundings: 'surroundings|context|omgivning',
  realistic: 'realistic|sun shadows|realistisk|sol skuggor',
  'around-ground': 'map|ground|street map|aerial photo|orthophoto|satellite|karta|mark|gatukarta|flygfoto|ortofoto',
  'around-neighbours': 'neighbours|neighbors|neighbouring buildings|houses around|grannar|grannhus|grannbyggnader',
  'around-christmas': 'christmas|decorations|eave lights|jul|juldekorationer|julbelysning',
  walk: 'walk|first person|eye height|game|walkthrough|gå|promenad|ögonhöjd',
  drawing: 'drawing|drawn plan|ritning',
  grid: 'grid|rutnät',
  missing: 'unbound lights|unlinked lamps|lights without link|not linked to home assistant|missing links|lampor utan koppling|lampor utan home assistant|okopplade lampor|saknade kopplingar',
  'place-devices': 'place devices|add home assistant devices|placera enheter',
  chat: 'chat|ai|assistant|agent|chatt|assistent',
  tasks: 'tasks|todo|issues|uppgifter|ärenden',
  help: 'help|keyboard shortcuts|change shortcuts|hjälp|kortkommandon|genvägar|ändra kortkommandon',
  lesson: 'practice lesson|tutorial|övningslektion|lär dig',
  'menu-new': 'new house|nytt hus',
  open: 'open file|öppna fil',
  'open-folder': 'open house folder|öppna husmapp',
  'open-archive': 'open project archive|hstudio|öppna projektarkiv',
  'menu-save': 'save|spara',
  'save-as': 'save as|download|spara som|ladda ner',
  'menu-save-project': 'save as project|spara som projekt',
  'menu-versions': 'earlier versions|history|backup|tidigare versioner|historik',
  'menu-alternatives': 'alternatives|designs|options|variants|compare|choose|alternativ|förslag|varianter|jämför|välj',
  'menu-renovation': 'renovation and timeline|demolition|renovering tidslinje|rivning',
  'export-archive': 'export project archive|exportera projektarkiv',
  'export-drawing': 'export drawing|pdf svg|print|exportera ritning|skriv ut',
  'export-drawing-set': 'export drawing set|pdf|exportera ritningsuppsättning',
  'export-model': 'export for other programs|cad dxf autocad|3d model glb gltf blender sketchup|bim ifc building model revit archicad|exportera till andra program|3d-modell|byggnadsmodell|bygghandling arkitekt',
  'menu-share': 'share a view|3d send partner carpenter|dela vy skicka snickare mäklare',
  'menu-wishes': 'wishes|requests|notes|önskemål|anteckningar',
  'menu-handbook': 'house handbook|pdf manual contractor|husets pärm|hantverkare|överlämning',
  'menu-sheets': 'drawing sheets|layout|ritningsblad',
  'menu-assets': 'assets models textures|tillgångar modeller texturer',
  'menu-measure': 'measuring session|laser meter readings paste measured values|lasermätare avstånd klistra in mått mätrunda',
  changes: 'changes|diff|ändringar',
  'menu-ha': 'home assistant settings|connection|inställningar anslutning',
  'menu-designer': 'dashboard designer|dashboard',
  undo: 'undo|ångra',
  redo: 'redo|gör om',
  copy: 'copy|kopiera',
  paste: 'paste|klistra in',
  'isolate-room': 'isolate room|show only this room|isolera rum|visa bara rummet',
  'whole-house': 'show whole house|leave isolation|visa hela huset',
  rename: 'rename|name|byt namn|döp om',
  'split-room': 'split room|dela rum',
  'merge-room': 'merge rooms|join|slå ihop rum',
  offset: 'offset wall|parallel|förskjut vägg|parallell',
  extend: 'extend wall|förläng vägg',
  trim: 'trim wall|cut|trimma vägg|kapa',
  'split-joints': 'split at joints|dela vid knutpunkter',
  'flip-hinge': 'flip hinge|door|vänd gångjärn|dörr',
  'flip-swing': 'flip swing|door|vänd slagriktning|dörr',
  'select-wall': 'select wall|markera vägg',
  turn: 'turn rotate 90|vrid rotera',
  'turn-back': 'turn rotate back -90|vrid tillbaka rotera',
  replace: 'replace|swap|exchange furniture|change type|byt ut|ersätt|byt möbel',
  duplicate: 'duplicate|clone|duplicera',
  delete: 'delete|remove|ta bort|radera',
  hide: 'hide selection|göm dölj',
  isolate: 'isolate selection|show only this|visa bara|isolera',
  lock: 'lock|lås',
  unlock: 'unlock|lås upp',
  frame: 'fit selection|zoom to selection|anpassa markering|zooma till',
  'make-component': 'make component|new component|reusable|definition|style|skapa komponent|ny komponent|återanvändbar',
  automate: 'automation with this|motion light|automatisera|automation med den här',
  automations: 'automation drafts|automations|rule|when motion then light|utkast till automation|automationer|regel',
  properties: 'properties|inspector|egenskaper',
  'show-all': 'show all|unhide|visa alla',
  'unlock-all': 'unlock all|lås upp alla',
  restore: 'show and unlock everything|visa och lås upp allt',
  'sel:type': 'select all of this type|markera alla av samma typ',
  'sel:room': 'select everything in this room|markera allt i rummet',
  'sel:box': 'box select|add with a box|markera med ruta',
  'sel:next': 'next object underneath|nästa objekt under',
  'copy-to': 'copy to floor|kopiera till våning',
  arrange: 'arrange|align|distribute|mirror|ordna|justera|fördela|spegla',
  floor: 'go to floor|storey|level|våning|plan',
  layer: 'layer|show hide|lager|visa dölj',
  label: 'labels|etiketter',
  tab: 'panel tab|side panel|sidopanel flik',
  'tab:properties': 'properties|egenskaper',
  'tab:furniture': 'furniture library|möbler',
  'tab:materials': 'materials|material',
  'tab:house': 'house|rooms|floors|hus|rum',
  'tab:tree': 'contents|navigator|tree|outline|find hidden things|innehåll|navigator|trädvy|hitta dolda saker',
  'theme:system': 'theme system|appearance|tema system|utseende',
  'theme:light': 'light theme|light mode|ljust tema|ljust läge',
  'theme:dark': 'dark theme|dark mode|mörkt tema|mörkt läge',
  'language:en': 'language english|språk engelska',
  'language:sv': 'language swedish|svenska|språk',
  units: 'units|measurements|enheter|måttenhet',
  snap: 'snap step|grid snapping|fästsprång|snappning',
  'ambient-occlusion': 'ambient occlusion|render quality|omgivningsocklusion',
  'drag-any': 'drag without selecting|dra utan att markera',
  'dark-canvas': 'dark drawing area|dark canvas|dark plan|mörk ritning|mörk ritytta',
  'reset-panel-layout': 'reset panel layout|återställ panellayout',
  example: 'open example|öppna exempel',
};

/** The canvas menu's actions, listed whether or not they apply now; else the reason says what to select. */
const SELECTION: [string, string][] = [
  ['isolate-room', msg('Select a room first')], ['rename', msg('Select a room first')], ['split-room', msg('Select a room first')], ['merge-room', msg('Select a room first')],
  ['offset', msg('Select a wall first')], ['extend', msg('Select a wall first')], ['trim', msg('Select a wall first')], ['split-joints', msg('Select a wall first')],
  ['flip-hinge', msg('Select a door first')], ['flip-swing', msg('Select a door first')], ['select-wall', msg('Select a door or window first')],
  ['turn', msg('Select one piece of furniture first')], ['turn-back', msg('Select one piece of furniture first')],
  ['replace', REPLACE_WHAT],
  ['duplicate', msg('Select something that can be copied')], ['delete', msg('Select something first')], ['hide', msg('Select something first')], ['isolate', msg('Select something first')],
  ['lock', msg('Select something unlocked first')], ['unlock', msg('Select something locked first')], ['frame', msg('Select something first')], ['properties', msg('Select something first')],
  ['automate', msg('Select a lamp, a sensor, a door or a room first')],
  ['make-component', msg('Select furniture, lamps, stairs or garden things first.')],
];

const LOCKED = msg('Locked. Unlock it to change it.');
/** A shortcut of shortcuts.ts as this computer writes it; `n`: which half of a shared row ("Undo · Redo"). */
const key = (id: string, n = 0): string => keyText(id).split(' · ')[n] ?? '';
const all = <T extends HTMLElement = HTMLElement>(s: string): T[] => [...document.querySelectorAll<T>(s)];
const one = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
/** A control's own words, already in the chosen language. */
const name = (el: Element): string => {
  const txt = el.querySelector('.txt')?.textContent;
  if (txt?.trim()) return txt.trim();
  const copy = el.cloneNode(true) as Element;
  for (const x of copy.querySelectorAll('kbd, .muted')) x.remove();
  return (el.getAttribute('aria-label') || copy.textContent || '').trim();
};

export function commandList(deps: CommandDeps): Command[] {
  const { ed } = deps, vp = ed.vp, out: Command[] = [];
  const noHouse = ed.doc ? '' : t('Open a house first.');
  const add = (id: string, group: string, label: string, run: () => unknown, o: { reason?: string; key?: string; words?: string } = {}) =>
    out.push({ id, group, label, run, words: o.words ?? WORDS[id] ?? '', reason: o.reason ?? '', ...(o.key ? { key: o.key } : {}) });
  const hasHa = one('#menu-ha')?.hidden === false;

  // --- tools ---
  for (const b of all<HTMLButtonElement>('#tools [data-tool]')) {
    const tool = b.dataset.tool!, level = b.dataset.level;
    add(`tool:${tool}`, t('Tools'), name(b), () => b.click(), {
      key: key(tool === 'furniture' ? 'furniture' : `tool:${tool}`),
      reason: noHouse || (level === 'floor' && vp.site ? t('Go to a floor first') : level === 'site' && !vp.site ? t('Go to the site first') : ''),
    });
  }

  add('ground-heights', t('Tools'), t('Bring in heights from a file…'), () => bringInHeights(ed), { reason: noHouse || (!vp.site ? t('Go to the site first') : '') });
  add('suggest-retaining', t('Tools'), t('Suggest retaining walls'), () => suggestRetaining(ed), {
    reason: noHouse || (!vp.site ? t('Go to the site first') : !hasTerrain(ed) ? t('Only on the site, where there is terrain') : '') });

  // --- views and floors ---
  for (const b of all<HTMLButtonElement>('#views [data-view]')) add(`view:${b.dataset.view}`, t('View'), name(b), () => b.click(), { key: key(`view:${b.dataset.view}`), reason: noHouse });
  add('render', t('View'), name(one('#render-button')!), () => one('#render-button')!.click(), { reason: noHouse });
  for (const [i, f] of [...vp.floors.entries()].sort((a, b) => b[1].z - a[1].z)) {
    const where = manyBuildings(vp.floors) && (f.building ?? f.name) !== f.name ? `${buildingName(f.building ?? null)} · ` : '';   // #598
    add(`floor:${f.id}`, t('Floor'), t('Floor: {name}', { name: where + f.name }), () => deps.setFloor(i), { words: `${f.name}|${WORDS.floor}`, reason: noHouse });
  }
  if (ed.house?.roofLevel) add('roof', t('Floor'), ed.house.roofLevel.name !== 'Roof' ? ed.house.roofLevel.name : t('Roof'), deps.setRoof);
  add('site', t('Floor'), t('Site'), deps.setSite, { key: key('site'), reason: noHouse });
  add('fit', t('View'), vp.site ? t('Fit the site') : t('Fit the floor'), deps.fit, { key: key('fit'), reason: noHouse });
  add('fit-house', t('View'), t('Fit the whole house'), () => vp.frame(vp.modelBox()), { key: key('fit-house'), reason: noHouse });
  for (const [id, sel] of [['zoom-in', '#zoom-in'], ['zoom-out', '#zoom-out']] as const) add(id, t('View'), name(one(sel)!), () => one(sel)!.click(), { reason: noHouse, key: key(id) });
  for (const [id, shortcut] of [['look-back', 'look:back'], ['look-forward', 'look:forward']] as const) {
    const b = one<HTMLButtonElement>(`#${id}`)!;
    add(id, t('View'), name(b), () => b.click(), { key: key(shortcut), reason: noHouse || (b.disabled ? t('Nothing looked at to go to') : '') });
  }
  for (const [id, shortcut] of [['camera-back', 'view-back'], ['camera-forward', 'view-forward']] as const) {
    const b = one<HTMLButtonElement>(`#${id}`)!;
    add(id, t('View'), name(b), () => b.click(), { key: key(shortcut), reason: noHouse || (b.hidden ? t('No other view to go to') : '') });
  }
  const walk = one<HTMLButtonElement>('#walk');
  if (walk) add('walk', t('View'), t('Walk'), () => walk.click(), { words: `Walk|${WORDS.walk}`, reason: noHouse });
  const views = one('#views-button');
  if (views) add('saved-views', t('View'), name(views), () => views.click(), { reason: noHouse });
  for (const [id, sel, shortcut] of [['whole', '#whole', 'whole'], ['auto-half-walls', '#auto-half-walls', ''], ['surroundings', '#site', 'surroundings'],
    ['realistic', '#realistic', ''], ['drawing', '#drawing', ''], ['grid', '#grid-visible', '']] as const) {
    const b = one<HTMLButtonElement>(sel);
    if (!b) continue;
    const label = b.getAttribute('aria-label') ?? name(b);
    add(id, t('View'), t('Show or hide: {name}', { name: label }), () => b.click(), {
      key: shortcut ? key(shortcut) : '', words: `${label}|${WORDS[id]}`, reason: noHouse || (b.hidden || b.disabled ? t('Not in this view') : ''),
    });
  }
  // the Around menu (#743): the same controls, so a map service's note comes first as from the menu
  const aroundMenu = one<HTMLDetailsElement>('#around-menu'), aroundWhy = noHouse || (!aroundMenu || aroundMenu.hidden ? t('Not in this view') : '');
  const ground = one<HTMLSelectElement>('#around-menu [data-around=ground]');
  for (const o of ground ? [...ground.options] : []) {
    add(`around-ground:${o.value || 'off'}`, t('View'), t('Ground: {name}', { name: o.text }), () => { ground!.value = o.value; ground!.dispatchEvent(new Event('change')); }, {
      words: `${o.text}|${WORDS['around-ground']}`, reason: aroundWhy || (ground!.disabled ? t('A map needs to know where the house is.') : ground!.value === o.value ? t('Already shown') : ''),
    });
  }
  for (const id of ['neighbours', 'christmas'] as const) {
    const box = one<HTMLInputElement>(`#around-menu [data-around=${id}]`);
    if (!box) continue;
    const label = box.parentElement!.textContent!.trim();
    add(`around-${id}`, t('View'), t('Show or hide: {name}', { name: label }), () => box.click(), {
      words: `${label}|${WORDS[`around-${id}`]}`, reason: aroundWhy || (box.disabled ? t('A map needs to know where the house is.') : ''),
    });
  }
  const xray = one<HTMLButtonElement>('#xray')!;               // a command toggles; the key and a press hold
  add('xray', t('View'), name(xray), () => xray.click(), { key: key('xray'), reason: noHouse || (xray.hidden ? t('Not in this view') : '') });
  const planOnly = vp.mode !== 'plan' || !!one('#plan-layers')?.hidden;
  for (const box of all<HTMLInputElement>('#plan-layers .layer-menu input[type=checkbox]')) {
    const id = `layer:${box.dataset.layer ?? (box.hasAttribute('data-audio-layer') ? 'audio' : 'sections')}`;
    const layer = box.previousElementSibling?.textContent?.trim() || box.getAttribute('aria-label') || '';
    add(id, t('Layers'), t('Show or hide: {name}', { name: layer }), () => box.click(), { words: `${layer}|${box.dataset.layer ?? ''}|${WORDS.layer}`, reason: noHouse || (planOnly || one('#show-layers')?.hidden ? t('Plan view only') : '') });
  }
  for (const box of all<HTMLInputElement>('#show-labels input, #show-floors input[type=checkbox], #show-terrain input')) {
    const label = box.parentElement!.textContent!.trim(), terrain = !!box.closest('#show-terrain');
    add(`label:${box.id}`, t('Layers'), t('Show or hide: {name}', { name: label }), () => box.click(), {
      words: `${label}|${box.id.replace(/-/g, ' ')}|${WORDS.label}`,
      reason: noHouse || (terrain && one('#show-terrain')?.hidden ? t('Only on the site, where there is terrain') : planOnly ? t('Plan view only') : ''),
    });
  }

  // --- the side panel and the house ---
  for (const b of all<HTMLButtonElement>('#panel-tabs [data-tab]')) {
    const id = `tab:${b.dataset.tab}`;
    add(id, t('Panel'), t('Open the {name} tab', { name: name(b) }), () => { b.click(); b.focus(); }, { words: `${name(b)}|${WORDS[id]}|${WORDS.tab}`, reason: noHouse });
  }
  add('missing', t('House'), t('Lights without a Home Assistant link'), deps.showMissing, { reason: noHouse });
  add('automations', t('House'), t('Automation drafts'), deps.automations, { reason: noHouse });
  add('place-devices', t('House'), t('Place devices…'), () => {
    deps.setTool('devices');
    const b = one<HTMLButtonElement>('.place-guide-open');
    if (b && b.getAttribute('aria-expanded') !== 'true') b.click();
  }, { reason: noHouse || (!hasHa ? t('Needs Home Assistant on the local server') : vp.site ? t('Go to a floor first') : '') });

  // --- files ---
  const needsHouse = ['menu-save', 'save-as', 'menu-save-project', 'menu-versions', 'menu-alternatives', 'menu-renovation', 'export-archive', 'export-drawing', 'export-drawing-set', 'export-model', 'menu-handbook', 'menu-share', 'menu-sheets', 'menu-measure', 'menu-wishes', 'menu-assets', 'changes'];
  for (const id of ['menu-new', 'open', 'open-folder', 'open-archive', ...needsHouse, 'menu-ha', 'menu-designer']) {
    const b = one<HTMLButtonElement>(`#${id}`);
    if (!b) continue;
    const hidden = b.hidden || b.classList.contains('hidden');
    const why = id === 'menu-ha' || id === 'menu-designer' ? t('Needs Home Assistant on the local server')
      : id === 'menu-renovation' ? one('#menu-renovation-why')?.textContent || t('Not available here') : t('Not available here');
    add(id, t('File'), name(b), () => b.click(), {
      key: b.querySelector('kbd')?.textContent ?? '', reason: (needsHouse.includes(id) && noHouse) || (hidden ? why : ''),
    });
  }
  for (const b of all<HTMLButtonElement>('#examples button[data-example]')) {
    add(`example:${b.dataset.example}`, t('File'), t('Open example: {name}', { name: name(b) }), () => b.click(), { words: `${name(b)}|${WORDS.example}` });
  }

  // --- edit ---
  add('undo', t('Edit'), t('Undo'), () => ed.undo(), { key: key('undo'), reason: noHouse || (ed.history.canUndo ? '' : t('Nothing to undo')) });
  add('redo', t('Edit'), t('Redo'), () => ed.redo(), { key: key('undo', 1), reason: noHouse || (ed.history.canRedo ? '' : t('Nothing to redo')) });
  add('copy', t('Edit'), t('Copy'), () => deps.clipboard('c'), { key: key('copy'), reason: noHouse || (ed.selection ? '' : t('Select something first')) });
  add('paste', t('Edit'), t('Paste'), () => deps.clipboard('v'), { key: key('copy', 1), reason: noHouse || (deps.canPaste() ? '' : t('Nothing has been copied')) });

  // --- the selection: the canvas menu's and the Selection menu's own entries ---
  const selecting = deps.tool() === 'select';
  const actionsNow = deps.context.commands(SELECTION.map(([id]) => id));
  for (const [i, a] of actionsNow.entries()) {
    add(a.id, t('Selection'), a.label, () => a.run(), {
      key: a.key ?? '',
      reason: noHouse || (!a.applies ? t(SELECTION[i]![1]) : !selecting ? t('Switch to the Select tool first') : a.held ? t(LOCKED) : ''),
    });
  }
  const bar = deps.selectionBar;
  const some = ed.selection ? (selecting ? '' : t('Switch to the Select tool first')) : t('Select something first');
  for (const item of bar.items()) {
    if (!['type', 'room', 'box', 'next'].includes(item.name)) continue;        // the rest are the canvas menu's, above
    const off = item.name === 'room' ? t('Select something in a room first') : item.name === 'box' ? t('Plan view only') : t('Click an object first.');
    add(`sel:${item.name}`, t('Selection'), item.label, () => bar.run(item.name), {
      key: item.key, reason: noHouse || (item.name === 'box' || item.name === 'next' ? (item.on ? '' : off) : some || (item.on ? '' : off)),
    });
  }
  add('whole-house', t('Selection'), t('Show whole house'), () => { exitRoom(ed); }, { key: 'Esc', reason: noHouse || (ed.states.room ? '' : t('No room is isolated')) });
  add('show-all', t('Selection'), t('Show all'), () => actions.showAll(ed), { reason: noHouse || (ed.states.hidden ? '' : t('Nothing is hidden')) });
  add('unlock-all', t('Selection'), t('Unlock all'), () => actions.unlockAll(ed), { reason: noHouse || (ed.states.locked ? '' : t('Nothing is locked')) });
  add('restore', t('Selection'), t('Show and unlock everything'), () => bar.run('restore'), { key: key('sel:restore'), reason: noHouse || (ed.states.hidden || ed.states.locked ? '' : t('Nothing is hidden or locked')) });
  if (ed.doc) {
    for (const f of bar.copyFloors()) add(`copy-to:${f.id}`, t('Selection'), t('Copy to floor: {name}', { name: f.name }), f.run, { words: `${f.name}|${WORDS['copy-to']}`, reason: some });
    for (const a of bar.arrangements()) {
      add(`arrange:${a.name}`, t('Selection'), a.label, a.run, { words: `${a.name.replace(/-/g, ' ')}|${WORDS.arrange}`, reason: ed.selected.length < 2 && !['wall', 'room'].includes(ed.selection?.kind ?? '') ? t('Select several things first') : !selecting ? t('Switch to the Select tool first') : a.on ? '' : t('Not for this selection') });
    }
  }

  // --- settings, help and the rest ---
  const choose = (select: HTMLSelectElement, value: string) => () => { select.value = value; select.dispatchEvent(new Event('change')); };
  for (const [sel, prefix, label] of [['#theme-choice', 'theme', msg('Theme: {name}')], ['#language-choice', 'language', msg('Language: {name}')],
    ['#units-choice', 'units', msg('Units: {name}')], ['#grid-step', 'snap', msg('Snap: {name}')]] as const) {
    const select = one<HTMLSelectElement>(sel);
    for (const o of select?.options ?? []) {
      const id = `${prefix}:${o.value}`;
      add(id, t('Settings'), t(label, { name: o.textContent!.trim() }), choose(select!, o.value), { words: `${o.textContent}|${WORDS[id] ?? WORDS[prefix] ?? ''}` });
    }
  }
  for (const id of ['ambient-occlusion', 'drag-any', 'dark-canvas']) {
    const box = one<HTMLInputElement>(`#${id}`)!, label = name(box.parentElement!);
    add(id, t('Settings'), t('Turn on or off: {name}', { name: label }), () => box.click(), { words: `${label}|${WORDS[id]}`, reason: box.disabled ? t('(3D views only)') : '' });
  }
  add('reset-panel-layout', t('Settings'), name(one('#reset-panel-layout')!), () => one('#reset-panel-layout')!.click());
  add('help', t('Help'), t('Keyboard shortcuts'), () => toggleHelp(true), { key: key('help') });
  add('lesson', t('Help'), t('Practice lesson'), () => window.dispatchEvent(new Event('home-studio:lesson')));
  for (const id of ['chat', 'tasks']) {             // only where the server offers them
    const b = one<HTMLButtonElement>(`#${id}-button`);
    if (b && !b.hidden) add(id, t('Help'), name(b), () => b.click());
  }
  return out;
}
