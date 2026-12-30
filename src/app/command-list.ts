// The editor's commands for the Ctrl/⌘+K box (#217, #364): one list, built when the box asks. Nothing is done here
// a second way: a command presses the button, box or menu entry that already does it, or calls the same function
// (the selection's actions are the canvas menu's and the Selection menu's own). Names come from those controls, the
// other names to search by (English and Swedish, never shown) from here, and shortcuts from shortcuts.ts.
// Ranking and the pinned and recent lists: command-search.ts. Where each one lives (the words at a row's right):
// command-places.ts. Rows for what is inside a panel or a pop-up: command-panels.ts. A command that needs another
// level or view gives `needs` and is taken there (command-go.ts); `reason` is for what the person must do first.
import { EDIT_PIECE_WHAT } from './piece-open.ts';
import { pointEdit } from './point-edit.ts';
import { REPLACE_WHAT } from './replace-item.ts';
import { showGarden } from './library.ts';
import { manyBuildings } from './building-floors.ts';
import { buildingName } from './building-view.ts';
import type { Searchable } from './command-search.ts';
import type { ContextMenu } from './context-menu.ts';
import type { Editor } from './editor.ts';
import * as actions from './selection-actions.ts';
import type { SelectionBar } from './selection-bar.ts';
import { exitRoom } from './room-view.ts';
import { anythingHidden, makePart, selectPart, showEverything } from './house-parts-ui.ts';
import { replaceSelection, showPlannedHouse } from './part-states-ui.ts';
import { partsOf } from '../core/house-parts.ts';
import { attachedRailingOf, joinable, joinRailing, makeRailingEditable, makeStepsStair, selectedRailing, splitRailing, stepsOf } from './railing-actions.ts';
import { floorAlignCommands } from './floor-align-ui.ts';
import { floorActions } from './panel-floor-settings.ts';
import { keyText, toggleHelp } from './shortcuts.ts';
import { bringInHeights } from './heights-import.ts';
import { hasTerrain, suggestRetaining } from './tool-retaining.ts';
import { away, goAndRun, interrupts, type Needs } from './command-go.ts';
import { openShow, rowReason } from './show-list.ts';
import { splitOpen } from './split-view.ts';
import type { ShowRow } from './show-rows.ts';
import { panelCommands, reveal } from './command-panels.ts';
import { msg, t } from './i18n.ts';
import { selectedRoof } from './roof-actions.ts';
import { joinChoices } from '../core/roof-joins.ts';
import { plotHouseCommands } from './plot-houses-commands.ts';
import { drawnAreaCommands } from './drawn-area.ts';
import { dropPieceCommands } from './drop-piece.ts';
import { siteHandCommands } from './site-handedit-commands.ts';
import { piecePick } from './piece-pick.ts';
import { startSolar } from './tool-solar.ts';
import { stairPick } from './stair-pick.ts';
import { wallPick } from './wall-pick.ts';
import { underActions } from './stair-under.ts';
import { offersWell } from './panel-window-well.ts';
import { openRepeat, repeatable } from './tool-repeat.ts';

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
  setView: (mode: 'plan' | 'floor') => void;
  toFloor: () => void;
  /** something is being drawn or dragged */
  busy: () => boolean;
  fit: () => void;
  fitHouse: () => void;
  /** as the + and - keys */
  zoomBy: (factor: number) => void;
  clipboard: (key: 'c' | 'v') => unknown;
  canPaste: () => boolean;
  showMissing: () => void;
  shoppingList: () => void;
  automations: () => void;
  context: ContextMenu;
  selectionBar: SelectionBar;
}

/** `went`: the command was taken to another level or view first. */
export type AddCommand = (id: string, group: string, label: string, run: (went?: boolean) => unknown,
  o?: { reason?: string; key?: string; words?: string; needs?: Needs }) => void;

/** Other names by command id: English and Swedish, '|' between names. */
export const WORDS: Record<string, string> = {
  'refuse-breaks': 'strict editing|free editing|refuse edits|allow rule breaks|constraints|drc|strikt redigering|fri redigering|vägra ändringar|tillåt regelbrott|regler',
  'tool:select': 'select move turn|select tool|pointer|markeraverktyget|markera flytta vrid|välj',
  'tool:walls': 'walls|draw wall|chimney|väggar|rita vägg|skorsten',
  'wall:low': 'low wall|half wall|knee wall|pony wall|partition|room divider|parapet|solid block|pillar|chimney core|låg vägg|halvvägg|bröstning|skärmvägg|halvhög vägg|avdelare|massivt block|pelare',
  'tool:openings': 'doors windows|add door|add window|dörrar fönster|öppningar|window|door|fönster|dörr',
  'tool:rooms': 'rooms|draw room|rum|rita rum',
  'stair:lw': 'winders|winder stair|winding stair|wedge steps|quarter turn|stairs without a landing|kvartssvängd trappa|svängd trappa|vinkeltrappa',
  'stair:uw': 'winders|winder stair|winding stair|wedge steps|half turn|stairs without a landing|halvsvängd trappa|svängd trappa|u-trappa',
  'stair:spiral': 'spiral staircase|spiral stairs|helical|round stairs|centre pole|spiraltrappa|vindeltrappa|rundtrappa',
  under: 'under the stairs|below the steps|open risers|closed stairs|solid stairs|storage under stairs|under trappan|öppen trappa|sluten trappa|sättsteg|massiv trappa',
  'tool:stairs': 'stairs|floor opening|void|hatch|trappa trappor|bjälklagsöppning|lucka',
  'tool:furniture': 'furniture|library|möbler|möbelbibliotek',
  'tool:devices': 'devices|lamps|sensors|enheter|lampor|sensorer',
  'roof-edge': 'parapet|flat roof|roof edge|coping|capping|overhang|sarg|taksarg|platt tak|krönbeslag|krönplåt|takkant|utsprång',
  'tool:roof': 'roof|dormer|chimney|half-hip|half-hipped|jerkinhead|hip drop|ridge off centre|off-centre ridge|asymmetric roof|pitch per side|other side pitch|tak|takkupa|skorsten|halvvalmat|halvvalm|valm|förskjuten nock|osymmetriskt tak|andra sidans lutning',
  'tool:paint': 'paint|colour|color|material|måla|färg',
  'paint-ceiling': 'ceiling|ceiling material|ceiling colour|panel ceiling|panelled ceiling|innertak|tak i rummet|måla tak|måla taket|paneltak|panel i taket',
  'paint-swap': 'swap colours|compare colours|two colours|second colour|other colour|byt färg|jämför färger|två färger|andra färgen',
  'tool:dimension': 'dimension|annotation|mått|måttsätt',
  'tool:underlay': 'underlay|trace plan image|trace walls|scan|spåra väggar|underlag|planritning bild',
  'tool:guides': 'guides|helper lines|hjälplinjer',
  'tool:section': 'section line|cut|sektion|snittlinje|section|snitt',
  'tool:hidden': 'in the walls|hidden wire pipe stud drain|i väggarna|dolda ledningar rör reglar',
  'tool:measure': 'measure|distance|ruler|mät|avstånd|linjal',
  'tool:paths': 'paths roads|drive|gångar vägar|uppfart',
  'tool:areas': 'areas|lawn|deck|pond|jetty|pier|boardwalk|deck on posts|posts|ytor|gräsmatta|trädäck|damm|brygga|spång|stolpar|däck på stolpar',
  'tool:fences': 'fences hedges|gate|staket häckar|grind',
  'railing-editable': 'make railing editable|free railing|edit deck railing|edit balcony railing|edit stair railing|stair railing|redigerbart räcke|ändra räcket|trappräcke',
  'railing-split': 'split railing|cut railing|dela räcke',
  'railing-join': 'join railings|merge railing|sammanfoga räcken',
  'piece:balcony': 'balcony|add a balcony|balkong|lägg till balkong',
  'piece:porch': 'porch roof|canopy|entrance roof|door canopy|lean-to|skärmtak|förstutak|entrétak|tak över dörren',
  'roof-solar': 'solar panels|photovoltaic|pv|solar cells|solceller|solpaneler|solcellsanläggning',
  'piece:carport': 'carport|car shelter|car port|parking roof|biltak|bilskydd',
  'tool:railings': 'railings|railing|handrail|balustrade|guard rail|balcony railing|deck railing|räcke|räcken|ledstång|balkongräcke|trallräcke',
  'tool:building': 'building|add building house cottage garage shed outbuilding template|byggnad|lägg till byggnad hus stuga garage förråd mall|second house|another house|ett hus till|andra huset',
  'tool:planting': 'planting|trees shrubs birch spruce pine|växter|plantera|träd buskar björk gran tall',
  'tool:parcel': 'property line|plot boundary parcel setback|tomtgräns|fastighet tomt avstånd till gräns',
  'tool:terrain': 'terrain|ground level|terräng|marknivå|slope|höjder',
  houses: 'houses on the plot|buildings|outbuildings|cottage|shed|garage|guest house|go inside|hus på tomten|byggnader|stugor|bodar|förråd|gäststuga',
  'try-house': 'try another house on the plot|small house|cottage|attefall|compare houses|prova ett hus|testa hus|nytt hus på tomten|stuga|attefallshus|friggebod|jämför hus',
  'make-house': 'shed to house|convert shed into building|cottage|bod till hus|gör om till hus|gör boden till ett hus|förråd|stuga',
  'drop-down': 'put down|drop down|drop to floor|on the ground|on the deck|floating|hangs in the air|height|sätt ner|ställ på golvet|på marken|på altanen|svävar|hänger i luften|höjd',
  'make-drawn': 'make drawn area|convert to area|paving|hedge|fence|pond|flowerbed|edit points|gör till ritad yta|beläggning|häck|staket|damm|rabatt|ändra punkter',
  'ground-heights': 'terrain import|elevation survey|contour lines|geotiff asc|importera terräng|höjddata|höjdkurvor|markhöjder',
  'suggest-retaining': 'retaining wall|suggest retaining walls|steep ground|slope|föreslå stödmurar|stödmur|brant mark|slänt',
  'level-area': 'level an area|flatten|flat pad|level ground|jämna till|plana ut|planera mark|plan yta',
  'level-here': 'level here|flatten|flat ground|level ground|jämna till här|plan mark',
  'ramp-profile': 'ramp profile|ramp levels|driveway ramp|rampens profil|ramp|nedfart',
  'view:floor': '3d view|3d vy|tredimensionell',
  'view:plan': 'plan view|2d|planvy|ritning',
  render: 'live|live states|home assistant|real states|levande|render|preview dashboard|rendera|rendering|förhandsvisa|dashboard preview|simulate',
  'render-picture': 'render|rendering|picture|photo|photorealistic|image|rendera|rendering|bild|foto|fotorealistisk',
  site: 'site|garden|plot|tomt|trädgård|whole plot|hela tomten|garden and buildings|trädgård och hus',
  roof: 'roof level|taknivå|tak',
  fit: 'fit floor|zoom to fit|frame|anpassa|visa hela planet',
  'fit-house': 'fit whole house|home|anpassa hela huset',
  'zoom-in': 'zoom in|zooma in',
  'zoom-out': 'zoom out|zooma ut',
  'look-back': 'back|previous selection|bakåt|föregående',
  'look-forward': 'forward|framåt|nästa',
  'camera-back': 'camera back|previous view|undo view|kamera bakåt|föregående vy',
  'camera-forward': 'camera forward|next view|kamera framåt|nästa vy',
  'saved-views': 'saved views|camera|sparade vyer|kamera|sparade kameror',
  lens: 'lens|fov|field of view|angle of view|wide angle|zoom lens|camera angle|perspective|objektiv|bildvinkel|vidvinkel|synfält|brännvidd|kameravinkel',
  whole: 'whole walls|full height walls|hela väggar',
  xray: 'x-ray|xray|see through walls|röntgen|se genom väggar|genomsiktligt',
  'auto-half-walls': 'auto half walls|cutaway|halva väggar|auto halvväggar',
  'property-line': 'property line|plot line|boundary|tomtgräns|tomtlinje',
  surroundings: 'surroundings|context|omgivning|ytterområde|ytterområden|garden|trädgård',
  realistic: 'realistic|sun shadows|realistisk|sol skuggor|sun|shadows|sunlight|sol|skuggor|solljus',
  'around-ground': 'map|ground|street map|aerial photo|orthophoto|satellite|karta|mark|gatukarta|flygfoto|ortofoto',
  'around-neighbours': 'neighbours|neighbors|neighbouring buildings|houses around|grannar|grannhus|grannbyggnader',
  'around-distance': 'distance|radius|how far|surroundings|horizon|avstånd|radie|hur långt|omgivning',
  'around-building': 'building round the home|apartment house|see through the building|cut the building|hide the building|huset runt hemmet|flerfamiljshus|dölj huset|genomskinligt hus',
  'around-christmas': 'christmas|decorations|eave lights|jul|juldekorationer|julbelysning',
  walk: 'walk|first person|eye height|game|walkthrough|gå|promenad|ögonhöjd',
  drawing: 'drawing|drawing view|drawn plan|ritning|rendered plan',
  grid: 'grid|rutnät|rutor',
  missing: 'unbound lights|unlinked lamps|lights without link|not linked to home assistant|missing links|lampor utan koppling|lampor utan home assistant|okopplade lampor|saknade kopplingar',
  'place-devices': 'place devices|add home assistant devices|placera enheter',
  'garden-things': 'tree|trees|bush|shrub|birch|spruce|pine|garden|parasol|trampoline|mailbox|träd|buske|buskar|björk|gran|tall|trädgård|parasoll|studsmatta|brevlåda',
  chat: 'chat|ai|assistant|agent|chatt|assistent',
  tasks: 'tasks|todo|issues|uppgifter|ärenden',
  help: 'help|keyboard shortcuts|change shortcuts|hjälp|kortkommandon|genvägar|ändra kortkommandon|shortcuts|keys|tangenter',
  lesson: 'practice lesson|tutorial|övningslektion|lär dig',
  'menu-new': 'new house|nytt hus',
  open: 'open file|öppna fil',
  'open-folder': 'open house folder|öppna husmapp',
  'open-archive': 'open project archive|hstudio|öppna projektarkiv',
  'menu-save': 'save|spara',
  'save-as': 'save as|download|spara som|ladda ner',
  'menu-save-project': 'save as project|spara som projekt',
  'menu-versions': 'all earlier versions|earlier versions|history|backup|tidigare versioner|historik|versions|yesterday|versioner|gårdagens version',
  'menu-styles': 'home styles|home style|styles|style|look|interior style|colour scheme|color scheme|paint the house|decorate|hemstilar|hemstil|stilar|stil|inredningsstil|färgskala|färgsättning|måla om|inred',
  'menu-alternatives': 'alternatives and designs|alternatives|designs|options|variants|compare|choose|alternativ|förslag|varianter|jämför|välj|second design|style version|new alternative|edit alternative|stilversion|nytt alternativ|ändra alternativ',
  'menu-renovation': 'renovation and timeline|demolition|renovering tidslinje|rivning',
  'export-archive': 'export project archive|exportera projektarkiv',
  'export-drawing': 'export drawing|pdf|pdf svg|print|exportera ritning|skriv ut|drawing pdf|print plan|skriva ut|facade|facades|elevation drawing|north facade|east facade|south facade|west facade|fasad|fasader|fasadritning|norrfasad|österfasad|söderfasad|västerfasad|bygglov|building permit',
  'export-drawing-set': 'export drawing set|exportera ritningsuppsättning|schedule|schedules|door schedule|ritningar|förteckning|dörrförteckning|facade drawings|fasadritningar',
  'export-model': 'export for other programs|cad dxf autocad|3d model glb gltf blender sketchup|bim ifc building model revit archicad|exportera till andra program|3d-modell|byggnadsmodell|bygghandling arkitekt|export|exportera',
  'menu-share': 'share a view|3d send partner carpenter|dela vy skicka snickare mäklare|share|dela',
  'menu-wishes': 'wishes|requests|notes|önskemål|anteckningar',
  'menu-handbook': 'house handbook|pdf manual contractor|husets pärm|hantverkare|överlämning',
  'menu-sheets': 'drawing sheets|layout|ritningsblad',
  'menu-quantities': 'quantities|floor area|wall area|how much paint|materials|mängder|golvyta|väggyta|hur mycket färg|material',
  'shopping-list': 'shopping list|what to buy|inköpslista|att köpa',
  'menu-garden-year': 'garden year|bloom calendar|flowering|when plants flower|gaps in bloom|trädgårdsåret|blomningskalender|blomning|när blommar|luckor',
  'menu-assets': 'files the house uses|filer huset använder|assets models textures|tillgångar modeller texturer',
  'menu-walk': 'walk round and link devices|link lamps by switching them on|find which device it is|pair|identify|gå runt och länka|koppla lampor|vilken lampa är det',
  'menu-measure': 'measuring session|laser meter readings paste measured values|lasermätare avstånd klistra in mått mätrunda',
  changes: 'changes since saving not saved|changes|diff|ändringar',
  'menu-ha-house': 'house in home assistant|publish|publish to dashboards|send to home assistant|fetch from home assistant|draft|sync|in step|combine|huset i home assistant|publicera|skicka till home assistant|hämta från home assistant|utkast|synka|i takt|slå ihop',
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
  'door-opens': 'sliding door|sliding doors|slide|pocket door|double door|hinged door|folding door|bifold|vikdörr|skjutdörr|skjutdörrar|skjutbar dörr|pardörr|gångjärn',
  'opening-look': 'glazing bars|muntins|window grid|side light|sidelight|folding door|three-pane window|sill board|threshold|casing|spröjs|spröjsar|spröjsat fönster|sidoljus|vikdörr|treluftsfönster|fönsterbräda|tröskel|foder',
  'opening-glass': 'glass|frosted glass|frosted|obscured glass|privacy glass|tinted glass|pane|panes|frostat glas|frostat|matt glas|glas|ruta|rutor|färgat glas',
  'window-well': 'window well|light well|area well|basement window|egress window|ljusbrunn|ljusbrunnar|källarfönster|ljusschakt',
  'opening-shape': 'round window|arched window|arched passage|six-sided window|hexagon|porthole|runt fönster|rund|välvt fönster|valvöppning|sexkantigt fönster|sexkant',
  turn: 'turn rotate 90|vrid rotera',
  'add-point': 'add point|add corner|new corner|lägg till punkt|lägg till hörn|nytt hörn',
  'remove-point': 'remove point|delete corner|remove corner|ta bort punkt|ta bort hörn',
  'turn-back': 'turn rotate back -90|vrid tillbaka rotera',
  'edit-roof': 'edit roof|roof handles|change roof|redigera tak|ändra tak',
  'roof-joins': 'runs into|joins|wing roof|l-shaped house|t-shaped house|valley|roof meets roof|löper in i|vinkelhus|flygeltak|ränndal|tak möter tak',
  'roof-against': 'against a wall|butts against|no overhang|mot en vägg|mot vägg|inget utsprång',
  'edit-piece': 'edit piece|edit furniture|change parts|furniture editor|parts of a piece|legs|cushions|redigera möbel|ändra delar|möbelredigerare|möbelns delar|bygg möbel',
  replace: 'replace|swap|exchange furniture|change type|byt ut|ersätt|byt möbel',
  duplicate: 'duplicate|clone|duplicera',
  repeat: 'repeat|row|in a row|along a line|array|copies|upprepa|rad|i rad|kopior',
  delete: 'delete|remove|ta bort|radera|erase|slänga',
  hide: 'hide selection|göm dölj|hide',
  isolate: 'isolate selection|show only this|visa bara|isolera',
  lock: 'lock|lås',
  unlock: 'unlock|lås upp',
  frame: 'fit selection|zoom to selection|anpassa markering|zooma till',
  'make-component': 'make component|new component|reusable|definition|style|skapa komponent|ny komponent|återanvändbar',
  automate: 'automation with this|motion light|automatisera|automation med den här',
  automations: 'automation drafts|automations|rule|when motion then light|utkast till automation|automationer|regel',
  properties: 'properties|inspector|egenskaper',
  'show-all': 'show all|unhide|visa alla',
  'house-today': 'today|existing|before|as it is|now|planned part|idag|dagens hus|befintligt|före|nu',
  'house-planned': 'planned|after|new|proposed|future|planerat|efter|nytt|förslag|framtida',
  'part-replaces': 'replace|replaces|instead of|becomes|remove|goes|ersätter|ersätt|i stället för|blir|rivs|tas bort',
  'make-part': 'make a part|part|extension|group|hide|gör en del|del|tillbyggnad|grupp|dölj',
  'show-everything': 'show everything|show all|unhide|hidden|hide|visa allt|visa alla|dolda|dölj|parts|delar',
  part: 'part|parts|extension|planned|built|hide|del|delar|tillbyggnad|planerad|byggd|dölj',
  'unlock-all': 'unlock all|lås upp alla',
  restore: 'show and unlock everything|visa och lås upp allt',
  'sel:type': 'select all of this type|markera alla av samma typ',
  'sel:room': 'select everything in this room|markera allt i rummet',
  'sel:box': 'box select|add with a box|markera med ruta',
  'sel:next': 'next object underneath|nästa objekt under',
  'copy-to': 'copy to floor|kopiera till våning',
  arrange: 'arrange|align|distribute|mirror|ordna|justera|fördela|spegla',
  floor: 'go to floor|storey|level|våning|plan',
  'floor-up': 'move floor up|reorder floors|storey level|flytta våningen upp|byt plats på våningar',
  'floor-down': 'move floor down|reorder floors|storey level|flytta våningen ner|byt plats på våningar',
  'floor-delete': 'delete floor|remove floor|storey level|ta bort våning|radera våningsplan',
  'align-floor': 'line up walls|align floors|align with floor above|floor below|basement|outer walls flush|linjera väggar|rikta ytterväggar|i liv|källare|våningen ovanför|våningen under|passa ihop våningarna',
  layer: 'layer|show hide|lager|visa dölj',
  label: 'labels|etiketter',
  tab: 'panel tab|side panel|sidopanel flik',
  'tab:properties': 'properties|egenskaper',
  'tab:furniture': 'furniture library|möbler',
  'tab:materials': 'materials|material',
  'tab:house': 'house|rooms|floors|hus|rum',
  'tab:tree': 'contents|navigator|tree|outline|find hidden things|innehåll|navigator|trädvy|hitta dolda saker',
  'detail': 'detail|quality|graphics|slow|lag|laptop|performance|faster|shadows|detaljer|grafik|trögt|långsam|snabbare|skuggor',
  'theme:system': 'theme system|appearance|tema system|utseende',
  'theme:light': 'light theme|light mode|ljust tema|ljust läge|ljust',
  'theme:dark': 'dark theme|dark mode|mörkt tema|mörkt läge|dark|mörkt',
  'language:en': 'language|språk|language english|språk engelska',
  'language:sv': 'language swedish|svenska|språk|language',
  units: 'units|measurements|måttenhet|måttenheter',
  'units:m': 'units|metres|måttenhet|måttenheter|meter',
  'units:ft-in': 'units|feet|inches|måttenhet|måttenheter|fot|tum',
  snap: 'snap step|grid snapping|fästsprång|snappning',
  'ambient-occlusion': 'ambient occlusion|render quality|3d rendering|3d quality|3d-kvalitet|omgivningsocklusion',
  'save-automatically': 'autosave|auto save|save by itself|spara automatiskt|autospara',
  'drag-any': 'drag without selecting|dra utan att markera',
  'empty-drag': 'selection square|selection rectangle|marquee|drag to select|drag to pan|markera med ruta|markeringsruta|panorera',
  'dark-canvas': 'dark drawing area|dark canvas|dark plan|mörk ritning|mörk ritytta',
  'reset-panel-layout': 'reset panel layout|återställ panellayout',
  // inside a panel, a pop-up or a tool's options (command-panels.ts)
  'light-levels': 'light levels|lux|brightness|how bright|illuminance|ljusnivåer|ljusstyrka|hur ljust',
  coverage: 'coverage|sensor range|motion sensors see|camera view|täckning|rörelsevakter ser|räckvidd sensorer',
  'label:terrain-runoff': 'runoff|rain water|drainage|flooding|avrinning|dagvatten|regnvatten|översvämning',
  studies: 'studies|study|analysis|analyses|studier|analys|beräkningar',
  sections: 'sections|cut through|front view|elevation of a wall|sektioner|snitt|väggvy|vy framifrån',
  'heat-loss': 'heat|heat loss|heating|insulation|energy|u-value|watts|värme|värmeförlust|uppvärmning|isolering|energi|u-värde|effektbehov',
  'radio-reach': 'wifi|wi-fi|wireless|internet|router|signal|zigbee|thread|access point|trådlöst|täckning wifi|räckvidd|nätverk|mesh',
  'mesh-links': 'zigbee links|mesh|link quality|lqi|network map|zigbee2mqtt|zha|repeater|zigbee-länkar|länkkvalitet|nätverkskarta|radiokarta|mesh-nät',
  'cut-fill': 'cut and fill|earthworks|excavation|digging|soil volume|schakt|schaktning|fyllning|fyllnad|gräva|schaktmassor|jordvolym',
  'solar-yield': 'solar yield|solar shade|solar panels shade|solar production|pv yield|expected yield|kwh from the roof|solelproduktion|solceller skugga|solpaneler skugga|elproduktion|solenergi',
  'sun-hours': 'sun hours|hours of sun|direct sunlight windows|soltimmar|sol i fönstren',
  'check-house': 'check|check the layout|worth a look|warnings|problems|mistakes|errors|issues in the house|check furniture|clearances|tight places|drc|kontrollera|kontroll|varningar|problem|fel|brister|trångt|fritt utrymme|värt att titta på',
  'design-rules': 'rules|design rules|constraints|drc rules|regler|designregler|avstånd|toleranser',
  'layer:audio': 'sound|speakers|noise|ljud|högtalare|buller',
  'sun-date': 'date|time of day|sun position|clock|season of the sun|datum|tid på dagen|klockslag|solens läge',
  weather: 'weather|väder',
  'weather:rain': 'rain|weather|regn|väder',
  'weather:snow': 'snow|weather|snö|väder',
  'weather:clear': 'weather|clear sky|väder|klar himmel',
  'weather:cloudy': 'weather|clouds|väder|moln',
  season: 'season|spring|summer|autumn|winter|årstid|vår|sommar|höst|vinter',
  'lamps:on': 'lamps on|lights on|night|tänd lampor|natt',
  'lamps:off': 'lamps off|lights off|släck lampor',
  'lamps:time': 'lamps by time|dusk|lampor efter tid|skymning',
  map: 'map|street map|aerial photo|satellite|neighbours|neighbors|neighbouring buildings|around the house|karta|flygfoto|satellit|grannar|grannhus|runt huset',
  'save-view': 'save view|save camera|bookmark|spara vy|spara kamera|bokmärke',
  tour: 'tour|play tour|walkthrough film|rundtur|spela rundtur',
  turntable: 'turntable|spin|rotate round the house|snurra|runt huset',
  video: 'video|film|record|movie|spela in|filma',
  'plan-layers': 'layers|plan layers|lager|planlager',
  pick: 'click picks first|active layer|klick väljer först',
  split: 'side by side|split view|plan and 3d|delad vy|plan och 3d',
  'undo-history': 'history this session|historik|undo history|steps|ångringshistorik|steg',
  settings: 'settings|preferences|options|inställningar|alternativ för editorn',
  search: 'command|commands|command palette|palette|search|find|kommando|kommandon|kommandopalett|palett|sök|hitta',
  'rename-house': 'rename house|house name|title|byt namn på huset|döp om huset|husets namn',
  'add-floor': 'add floor|new floor|upper floor|another storey|copy floor|lägg till våning|ny våning|övervåning|kopiera våning',
  'line-up': 'align with the map|match the road|move the plot|move the house and the plot|shift the map|rotate the map|turn the plot|road does not match|passa in tomten|rikta in|flytta tomten|flytta kartan|vrid tomten|vrid kartan|vägen stämmer inte|justera mot vägen|linjera',
  'place-on-map': 'position|where the house is|address|coordinates|läge|plats|adress|koordinater|placera på kartan',
  'home-building': 'apartment house|apartment building|apartment block|block of flats|building round the home|put the apartment in its building|which floor|floors up|stairwell|condominium|flerfamiljshus|flerbostadshus|hyreshus|lägenhetshus|lägenhet|bostadsrätt|våning|trapphus|huset lägenheten ligger i|byggnaden runt hemmet',
  'fetch-neighbours': 'fetch neighbours|get neighbours|neighbouring houses|download buildings|hämta grannar|hämta grannhus|hämta byggnader',
  areas: 'areas|living area|secondary area|footprint|gross area|floor area|boarea|biarea|byggnadsarea|bruttoarea|boyta|biyta|kvadratmeter',
  'house-settings': 'house settings|project settings|settings of the house|husets inställningar|projektinställningar|inställningar för huset',
  'usual-sizes': 'usual sizes|defaults|standard sizes|wall thickness|vanliga mått|standardmått|väggtjocklek',
  'this-floor': 'this floor|ceiling height|room height|floor height|level of the floor|den här våningen|takhöjd|rumshöjd|våningshöjd|våningens nivå',
  'floor-sizes': 'sizes on this floor|wall thickness on this floor|mått på våningen|väggtjocklek på våningen',
  'floor-settings': 'floor settings|floor name|rename floor|facade|sloped ceiling|våningens inställningar|byt namn på våningen|fasad|snedtak',
  'corner-boards': 'corner boards|corner trim|facade corners|white corners|trim boards|knutbrädor|knutar|hörnbrädor|vita knutar|fasadhörn',
  'floor-buildup': 'floor layers|slab|bjälklag|golvets lager',
  'plot-ground': 'plot size|ground level|grade|tomtens storlek|marknivå',
  'house-language': 'house language|language of names|husets språk',
  measured: 'measurements|confirmed measurements|certainty|sources|uppmätt|bekräftade mått|källor',
  collections: 'collections|saved searches|groups|samlingar|sparade sökningar',
  components: 'components|styles|window styles|komponenter|stilar|fönsterstilar|door styles|muntins|glazing bars|cabinets|dörrstilar|spröjs|skåp',
  inventory: 'inventory|warranty|service|serial number|receipts|inventarie|garanti|kvitton|serienummer',
  'ground-points': 'points and lines of the ground|spot heights|contour lines|pads|markens punkter och linjer|höjdpunkter|höjdkurvor',
  circuits: 'circuits|fuses|electrical groups|grupper|säkringar|elcentral',
  foundation: 'foundation|crawl space|slab on ground|grund|krypgrund|platta på mark',
  'sit-on-ground': 'sit on ground|pad|settle|ställ på marken|markplatta|platå',
  'kept-rules': 'kept rules|distances kept|regler som hålls|avstånd som hålls',
  'ha-links': 'broken links|renamed entities|entities that are gone|trasiga kopplingar|omdöpta entiteter|entity|entities|entitet|enheter i home assistant',
  people: 'people|persons|bluetooth presence|room presence|bermuda|espresense|who is home|personer|närvaro|vem är hemma|vem är i vilket rum|bluetooth',
  'plot:line': 'survey points|import plot|draw property line|inmätta punkter|importera tomt|rita tomtgräns|boundary|plot boundary|inmätning',
  'plot:limits': 'building rights|building regulations|setbacks|byggrätt|detaljplan|byggregler|largest area|max area|planning permission|bygglov',
  'plot:ground': 'slope|sloping plot|fall|corner heights|lutning|sluttning|hörnhöjder|terrain|retaining walls|terräng|stödmurar',
  example: 'open example|öppna exempel',
};

/** The canvas menu's actions, listed whether or not they apply now; else the reason says what to select. */
const SELECTION: [string, string][] = [
  ['isolate-room', msg('Select a room first')], ['rename', msg('Select a room first')], ['split-room', msg('Select a room first')], ['merge-room', msg('Select a room first')],
  ['offset', msg('Select a wall first')], ['extend', msg('Select a wall first')], ['trim', msg('Select a wall first')], ['split-joints', msg('Select a wall first')],
  ['flip-hinge', msg('Select a door first')], ['flip-swing', msg('Select a door first')], ['select-wall', msg('Select a door or window first')],
  ['turn', msg('Select one piece of furniture, one roof or one garden shape first')], ['turn-back', msg('Select one piece of furniture, one roof or one garden shape first')],
  ['remove-point', msg('Click a point of a garden shape first')],
  ['edit-roof', msg('Select a roof in the whole plot first')], ['edit-piece', EDIT_PIECE_WHAT], ['replace', REPLACE_WHAT],
  ['duplicate', msg('Select something that can be copied')], ['delete', msg('Select something first')], ['hide', msg('Select something first')], ['isolate', msg('Select something first')],
  ['lock', msg('Select something unlocked first')], ['unlock', msg('Select something locked first')], ['frame', msg('Select something first')], ['properties', msg('Select something first')],
  ['automate', msg('Select a lamp, a sensor, a door or a room first')],
  ['make-component', msg('Select furniture, lamps, stairs or garden things first.')],
];

/** Tools that draw on the plan only (setTool in main.ts shows it). */
const PLAN_TOOLS = ['dimension', 'underlay', 'guides', 'section', 'hidden'];

/** Switches of the Layers list that are off to begin with: coming from another view, on is what was asked for. */
const LATER = ['terrain-relief', 'auto-dims'];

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
  const busy = deps.busy() ? t('Finish or cancel what you are drawing first') : '';
  const add: AddCommand = (id, group, label, run, o = {}) => {
    const { needs } = o, own = o.words ?? '', more = WORDS[id] ?? WORDS[id.split(':')[0]!] ?? '', names = !more || own.includes(more) ? own : `${own}|${more}`;
    out.push({ id, group, label, words: names, reason: (needs && noHouse) || o.reason || (busy && (interrupts(id) || (needs && away(vp, needs))) ? busy : ''),
      run: needs && away(vp, needs) ? () => goAndRun({ ed, toFloor: deps.toFloor, setSite: deps.setSite, setView: deps.setView }, needs, run) : () => run(),
      ...(o.key ? { key: o.key } : {}) });
  };
  const hasHa = one('#menu-ha')?.hidden === false;

  // --- tools ---
  for (const b of all<HTMLButtonElement>('#tools [data-tool]')) {
    const tool = b.dataset.tool!, level = b.dataset.level;
    add(`tool:${tool}`, t('Tools'), name(b), () => (ed.alternative && tool !== 'select' ? void ed.lookOnly() : b.click()), {
      key: key(tool === 'furniture' ? 'furniture' : `tool:${tool}`), reason: noHouse,
      // looked at only; the roof level has the Roof tool; Furniture is on floors and the plot (#853), placed from the roof on a floor
      needs: ed.alternative || (level === 'floor' && vp.roof && tool === 'roof') ? {} : !level ? (tool === 'furniture' && vp.roof ? { level: 'floor' as const } : {})
        : { level: level as 'floor' | 'site', ...(PLAN_TOOLS.includes(tool) ? { view: 'plan' as const } : {}) },
    });
  }

  // #888: a low wall or a solid block is a choice of Walls
  add('wall:low', t('Tools'), t('Low wall or block'), () => { if (ed.alternative) return void ed.lookOnly(); wallPick.want = 'block'; deps.setTool('walls'); }, { reason: noHouse, needs: { level: 'floor' } });
  // #762: Railings is a mode of Walls and Fences & hedges, not a rail button of its own
  add('tool:railings', t('Tools'), t('Railings'), () => (ed.alternative ? void ed.lookOnly() : deps.setTool('railings')), { key: key('tool:railings'), reason: noHouse });
  // #797: ready-made pieces: Balcony and Porch roof are choices of Doors & windows, Carport of Building
  const piece = (id: 'balcony' | 'porch' | 'carport', label: string, tool: string, level: 'floor' | 'site') =>
    add(`piece:${id}`, t('Tools'), label, () => { if (ed.alternative) return void ed.lookOnly(); piecePick.want = id; deps.setTool(tool); }, { reason: noHouse, needs: { level } });
  piece('balcony', t('Add a balcony'), 'openings', 'floor');
  piece('porch', t('Add a porch roof'), 'openings', 'floor');
  piece('carport', t('Add a carport'), 'building', 'site');
  add('roof-solar', t('Tools'), t('Add solar panels'), () => startSolar(ed), { reason: noHouse || (ed.house?.site.roofs.some((r) => r.type !== 'flat' && !r.outline) ? '' : t('The house needs a sloping roof first')) });   // #878
  // #875, #876: the turning stairs are kinds of the Stair tool; #893: the row in Properties
  for (const [k, label] of [['lw', t('Add an L stair with wedge steps')], ['uw', t('Add a U stair with wedge steps')], ['spiral', t('Add a spiral stair')]] as const) {
    add(`stair:${k}`, t('Tools'), label, () => { if (ed.alternative) return void ed.lookOnly(); stairPick.want = k; deps.setTool('stairs'); }, { reason: noHouse, needs: { level: 'floor' } });
  }
  for (const a of underActions(ed)) add(a.id, t('Selection'), a.label, () => (ed.alternative ? void ed.lookOnly() : a.run()), { reason: noHouse || a.reason });
  add('ground-heights', t('Tools'), t('Bring in heights from a file…'), () => bringInHeights(ed), { needs: { level: 'site' } });
  add('suggest-retaining', t('Tools'), t('Suggest retaining walls'), () => suggestRetaining(ed), {
    needs: { level: 'site' }, reason: hasTerrain(ed) ? '' : t('Only on the whole plot, where there is terrain') });

  // --- views and floors ---
  for (const b of all<HTMLButtonElement>('#views [data-view]')) add(`view:${b.dataset.view}`, t('View'), name(b), () => b.click(), { key: key(`view:${b.dataset.view}`), reason: noHouse });
  add('render', t('View'), name(one('#render-button')!), () => one('#render-button')!.click(), { reason: noHouse });
  add('render-picture', t('View'), t('Render a picture'), () => one('#picture-button')!.click(), { reason: noHouse });
  for (const [i, f] of [...vp.floors.entries()].sort((a, b) => b[1].z - a[1].z)) {
    const where = manyBuildings(vp.floors) && (f.building ?? f.name) !== f.name ? `${buildingName(f.building ?? null)} · ` : '';   // #598
    add(`floor:${f.id}`, t('Floor'), t('Floor: {name}', { name: where + f.name }), () => deps.setFloor(i), { words: `${f.name}|${WORDS.floor}`, reason: noHouse });
  }
  if (ed.house?.roofLevel) add('roof', t('Floor'), ed.house.roofLevel.name !== 'Roof' ? ed.house.roofLevel.name : t('Roof'), deps.setRoof);
  add('site', t('Floor'), t('Whole plot'), deps.setSite, { key: key('site'), reason: noHouse });
  // not taken there: these change a floor, so it must be the one being looked at
  for (const a of floorActions(ed)) add(a.id, t('Floor'), a.label, a.run, { reason: noHouse || (vp.site || vp.roof ? t('Go to a floor first') : a.reason) });   // #754
  for (const a of floorAlignCommands(ed)) add(a.id, t('Floor'), a.name, a.run, { words: WORDS['align-floor'], reason: noHouse || (vp.site || vp.roof ? t('Go to a floor first') : a.reason) });   // #774
  add('fit', t('View'), vp.site ? t('Fit the whole plot') : t('Fit the floor'), deps.fit, { key: key('fit'), reason: noHouse });
  add('fit-house', t('View'), t('Fit the whole house'), deps.fitHouse, { key: key('fit-house'), reason: noHouse });
  for (const [id, factor] of [['zoom-in', 1.25], ['zoom-out', 1 / 1.25]] as const) add(id, t('View'), name(one(`#${id}`)!), () => deps.zoomBy(factor), { reason: noHouse, key: key(id) });
  for (const [id, shortcut] of [['look-back', 'look:back'], ['look-forward', 'look:forward']] as const) {
    const b = one<HTMLButtonElement>(`#${id}`)!;
    add(id, t('View'), name(b), () => b.click(), { key: key(shortcut), reason: noHouse || (b.disabled ? t('Nothing looked at to go to') : '') });
  }
  for (const [id, shortcut] of [['camera-back', 'view-back'], ['camera-forward', 'view-forward']] as const) {
    const b = one<HTMLButtonElement>(`#${id}`)!;
    add(id, t('View'), name(b), () => b.click(), { key: key(shortcut), reason: noHouse || (b.hidden ? t('No other view to go to') : '') });
  }
  const walk = one<HTMLButtonElement>('#walk');
  if (walk) add('walk', t('View'), t('Walk'), () => walk.click(), { words: `Walk|${WORDS.walk}`, reason: noHouse || (walk.disabled ? walk.title : '') });
  const views = one('#views-button');
  if (views) add('saved-views', t('View'), t('Saved views'), () => views.click(), { reason: noHouse });
  // `on`: off to begin with, so whoever comes from another view wants to see it: it is not switched off on arrival
  for (const [id, sel, shortcut, needs, on] of [['whole', '#whole', 'whole', { level: 'floor', view: 'floor' }, true], ['auto-half-walls', '#auto-half-walls', '', { level: 'floor', view: 'floor' }, false],
    ['surroundings', '#site', 'surroundings', { level: 'floor', view: 'floor' }, false], ['property-line', '#property-line', '', { level: 'site' }, true], ['realistic', '#realistic', '', { view: 'floor' }, true],
    ['drawing', '#drawing', '', { view: 'plan' }, false], ['grid', '#grid-visible', '', {}, false]] as const) {
    const b = one<HTMLButtonElement>(sel);
    if (!b) continue;
    const label = b.getAttribute('aria-label') ?? name(b), row = ({ whole: 'whole', 'auto-half-walls': 'auto', 'property-line': 'plot', realistic: 'realistic' } as Partial<Record<string, ShowRow>>)[id];
    // side by side the walls are its 3D pane's (#780): no view to go to
    const where: Needs = splitOpen() && (id === 'whole' || id === 'auto-half-walls') ? { level: 'floor' } : needs;
    add(id, t('View'), t('Show or hide: {name}', { name: label }), (went) => { if (!(on && went && b.getAttribute('aria-pressed') === 'true')) b.click(); }, {
      key: shortcut ? key(shortcut) : '', words: label, needs: where, reason: noHouse || (row ? rowReason(row) : ''),
    });
  }
  // the lens (#832): the slider in Show, and back to normal
  const lens = one<HTMLInputElement>('#lens'), normalLens = one<HTMLButtonElement>('#lens-normal');
  if (lens && normalLens) {
    const where: Needs = splitOpen() ? {} : { view: 'floor' };
    add('lens', t('View'), t('Lens: how wide the camera sees'), () => { openShow(); lens.focus(); }, { needs: where, reason: noHouse });
    if (!normalLens.hidden) add('lens-normal', t('View'), t('Normal lens'), () => normalLens.click(), { needs: where, reason: noHouse });
  }
  // Around it in Show (#743): the same controls, so a map service's note comes first as from the list
  const aroundNeeds: Needs = vp.mode === 'plan' && !vp.site ? { view: 'floor' } : {};
  const ground = one<HTMLSelectElement>('#around-menu [data-around=ground]'), map = one<HTMLInputElement>('#around-menu [data-around=map]');
  for (const o of ground && map ? [{ value: '', text: t('Off|ground') }, ...ground.options] : []) {
    const value = o.value, now = map!.checked ? ground!.value : '';
    add(`around-ground:${value || 'off'}`, t('View'), t('Ground: {name}', { name: o.text }), () => {
      if (!value) return void (map!.checked && map!.click());
      ground!.value = value;
      ground!.dispatchEvent(new Event('change'));
    }, { needs: aroundNeeds, words: o.text, reason: rowReason('map') || (now === value && !aroundNeeds.view ? t('Already shown') : '') });
  }
  const far = one<HTMLSelectElement>('#around-menu [data-around=distance]');
  if (far) add('around-distance', t('View'), t('How far round the house'), () => { openShow(); far.focus(); }, { needs: aroundNeeds, reason: rowReason('distance') });
  const round = one<HTMLSelectElement>('#around-menu [data-around=building]');       // #917: for a home in a building
  if (round && !round.closest<HTMLElement>('.row')!.hidden) add('around-building', t('View'), t('Building round the home'), () => { openShow(); round.focus(); });
  for (const id of ['neighbours', 'christmas'] as const) {
    const box = one<HTMLInputElement>(`#around-menu [data-around=${id}]`);
    if (!box) continue;
    const label = box.parentElement!.textContent!.trim(), needs: Needs = id === 'christmas' && vp.mode === 'plan' ? { view: 'floor' } : aroundNeeds;
    add(`around-${id}`, t('View'), t('Show or hide: {name}', { name: label }), (went) => { if (!(went && box.checked)) box.click(); }, { needs, words: label, reason: rowReason(id) });
  }
  const xray = one<HTMLButtonElement>('#xray')!;               // a command toggles; the key and a press hold
  add('xray', t('View'), name(xray), () => xray.click(), { key: key('xray'), needs: { view: 'floor' } });
  for (const box of all<HTMLInputElement>('#plan-layers .layer-menu input[type=checkbox]')) {
    if (!box.dataset.layer) continue;                         // Audio is a study: command-panels.ts
    const id = `layer:${box.dataset.layer}`, at = `[data-layer="${box.dataset.layer}"]`;
    const layer = box.previousElementSibling?.textContent?.trim() || box.getAttribute('aria-label') || '';
    add(id, t('Layers'), t('Show or hide: {name}', { name: layer }), () => one(`#plan-layers .layer-menu ${at}`)!.click(), { words: `${layer}|${box.dataset.layer}|${WORDS.layer}`,
      needs: id === 'layer:walls-hidden' ? { level: 'floor' } : { level: 'floor', view: 'plan', drawn: true } });
  }
  for (const box of all<HTMLInputElement>('#show-labels input, #show-floors input[type=checkbox], #show-terrain input')) {
    if (box.id === 'terrain-runoff') continue;                // a study too
    const label = box.parentElement!.textContent!.trim(), terrain = !!box.closest('#show-terrain'), other = !!box.closest('#show-floors');
    add(`label:${box.id}`, t('Layers'), t('Show or hide: {name}', { name: label }), (went) => { if (!(went && box.checked && LATER.includes(box.id))) box.click(); }, {
      words: `${label}|${box.id.replace(/-/g, ' ')}|${WORDS.label}`, needs: terrain ? { level: 'site', view: 'plan', drawn: true } : { view: 'plan', ...(other ? { level: 'floor', drawn: true } : {}) },
      reason: terrain ? (hasTerrain(ed) ? '' : t('Only on the whole plot, where there is terrain')) : other && box.disabled ? t('Not for this floor') : '',
    });
  }

  // --- the side panel and the house ---
  for (const b of all<HTMLButtonElement>('#panel-tabs [data-tab]')) {
    const id = `tab:${b.dataset.tab}`;
    add(id, t('Panel'), t('Open the {name} tab', { name: name(b) }), () => { b.click(); b.focus(); }, { words: `${name(b)}|${WORDS[id]}|${WORDS.tab}`, reason: noHouse });
  }
  plotHouseCommands(ed, add);
  dropPieceCommands(ed, add);        // furniture put on what is under it (#1001)
  drawnAreaCommands(ed, add);        // a placed paving, hedge ... made a drawn area (#861)
  siteHandCommands(ed, add);          // level an area, level here, a ramp's profile (#771)
  add('shopping-list', t('House'), t('Shopping list…'), deps.shoppingList, { reason: noHouse });
  add('missing', t('House'), t('Lights without a Home Assistant link'), deps.showMissing, { reason: noHouse });
  add('automations', t('House'), t('Automation drafts'), deps.automations, { reason: noHouse });
  add('garden-things', t('House'), t('Place trees and garden things…'), () => { showGarden(); one<HTMLButtonElement>('#panel-tabs [data-tab=furniture]')!.click(); }, { needs: { level: 'site' }, reason: noHouse });
  add('place-devices', t('House'), t('Place devices…'), () => {
    deps.setTool('devices');
    const b = one<HTMLButtonElement>('.place-guide-open');
    if (b && b.getAttribute('aria-expanded') !== 'true') b.click();
  }, { needs: { level: 'floor' }, reason: hasHa ? '' : t('Needs Home Assistant on the local server') });

  // --- files ---
  const needsHouse = ['menu-save', 'save-as', 'menu-save-project', 'menu-versions', 'menu-alternatives', 'menu-styles', 'menu-renovation', 'export-archive', 'export-drawing', 'export-drawing-set', 'export-model', 'menu-handbook', 'menu-share', 'menu-sheets', 'menu-quantities', 'menu-garden-year', 'menu-measure', 'menu-walk', 'menu-wishes', 'menu-assets', 'changes'];
  const group = (id: string) => (['changes', 'menu-versions'].includes(id) ? t('Edit') : ['menu-ha', 'menu-designer'].includes(id) ? t('Settings')
    : one(`#${id}`)!.closest('#file-menu') ? t('File') : t('House'));
  for (const id of ['menu-new', 'open', 'open-folder', 'open-archive', ...needsHouse, 'menu-ha-house', 'menu-ha', 'menu-designer']) {
    const b = one<HTMLButtonElement>(`#${id}`);
    if (!b) continue;
    const hidden = b.hidden || b.classList.contains('hidden');
    const why = id === 'menu-ha' || id === 'menu-designer' ? t('Needs Home Assistant on the local server') : t('Not available here');
    const none = id === 'menu-renovation' ? one('#menu-renovation-why')!.textContent! : '';
    add(id, group(id), name(b), () => b.click(), {
      key: b.querySelector('kbd')?.textContent ?? '', reason: (needsHouse.includes(id) && noHouse) || (hidden ? why : none),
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
  // the door's "Opens" row (#778): where a door is made a sliding one
  const at = ed.selection, door = at?.kind === 'opening' && (ed.doc?.get(at.path) as { type?: unknown } | undefined)?.type === 'door';
  add('door-opens', t('Selection'), t('How the door opens: sliding or on hinges'), () => {
    deps.context.commands(['properties'])[0]?.run();
    reveal(() => one('#panel-body .door-opens'), 'button[aria-pressed="true"]');
  }, { reason: noHouse || (door ? '' : t('Select a door first')) });
  // how it looks and its shape (#883, #884): the rows of its Properties, also with several windows selected
  const kinds = ed.selected.map((s) => (s.kind === 'opening' ? (ed.doc?.get(s.path) as { type?: unknown } | undefined)?.type ?? 'window' : ''));
  const rowOf = (selector: string) => () => { deps.context.commands(['properties'])[0]?.run(); reveal(() => one(selector), 'button[aria-pressed="true"]'); };
  add('opening-look', t('Selection'), t('How the door or window looks: panes, glazing bars, side light'), rowOf('#panel-body .style-rows .style-pictures'),
    { reason: noHouse || (kinds.length === 1 && (kinds[0] === 'door' || kinds[0] === 'window') ? '' : t('Select a door or window first')) });
  const wellKind = kinds.length === 1 && (kinds[0] === 'door' || kinds[0] === 'window');
  add('opening-glass', t('Selection'), t('Glass of the door or window: clear, frosted or another material'), rowOf('#panel-body [data-glass-row]'),
    { reason: noHouse || (kinds.length === 1 && (kinds[0] === 'door' || kinds[0] === 'window') ? '' : t('Select a door or window first')) });
  add('window-well', t('Selection'), t('Window well outside a basement window or door'), rowOf('#panel-body [data-window-well]'),
    { reason: noHouse || (!wellKind ? t('Select a door or window first') : offersWell(ed, ed.selected[0]) ? '' : t('Select a window or door whose lower edge is below the ground outside')) });
  add('opening-shape', t('Selection'), t('Shape of the window or passage: round, arched, six-sided'), rowOf('#panel-body .shape-pictures'),
    { reason: noHouse || (kinds.length && kinds.every((k) => k === 'window' || k === 'open') ? '' : t('Select a window or a passage first')) });
  // a roof of an L- or T-shaped house running into another, and the sides against a wall (#889): rows of its Properties
  const sr = ed.house ? selectedRoof(ed) : null, roofNow = sr ? ed.house!.site.roofs[sr.i] : undefined;
  add('roof-joins', t('Selection'), t('Runs into (another roof)'), rowOf('#panel-body [data-roof=joins]'),
    { reason: noHouse || (!sr ? t('Select a roof first') : joinChoices(ed.house!, sr.i).length || roofNow?.joins ? '' : t('Select a roof that overlaps another roof')) });
  add('roof-against', t('Selection'), t('Against a wall'), rowOf('#panel-body [data-roof=against]'),
    { reason: noHouse || (!sr ? t('Select a roof first') : roofNow?.type !== 'hip' && !roofNow?.continues && !roofNow?.outline ? '' : t('Select a gable, shed or flat roof first')) });
  const flatRoof = ed.selected.length === 1 && ed.selected[0]!.kind === 'roof' && (ed.doc?.get(ed.selected[0]!.path) as { type?: unknown } | undefined)?.type === 'flat';
  add('roof-edge', t('Selection'), t('Edge of a flat roof: overhang or parapet'), rowOf('#panel-body [data-roof="edge"] select'), { reason: noHouse || (flatRoof ? '' : t('Select a flat roof first')) });
  add('repeat', t('Selection'), t('Repeat'), () => openRepeat(ed), { reason: noHouse || (repeatable(ed) ? '' : t('Select something that can be copied')) });
  // a point of the selected garden shape (#848): the panel's button; on the canvas a click on a +
  add('add-point', t('Selection'), t('Add point'), () => pointEdit(ed)?.add(), { reason: noHouse || (pointEdit(ed)?.points() ? '' : t('Select a garden shape first')) });
  const bar = deps.selectionBar;
  const some = ed.selection ? (selecting ? '' : t('Switch to the Select tool first')) : t('Select something first');
  for (const item of bar.items()) {
    if (!['type', 'room', 'box', 'next'].includes(item.name)) continue;        // the rest are the canvas menu's, above
    const off = item.name === 'room' ? t('Select something in a room first') : t('Click an object first.');
    add(`sel:${item.name}`, t('Selection'), item.label, () => bar.run(item.name), {
      key: item.key, ...(item.name === 'box' ? { needs: { view: 'plan' as const } } : {}),
      reason: noHouse || (item.name === 'box' ? '' : item.name === 'next' ? (item.on ? '' : off) : some || (item.on ? '' : off)),
    });
  }
  // #762: railings: the selection's attached railing made one of its own; the selected railing split or joined
  const attached = attachedRailingOf(ed, ed.selection), rail = selectedRailing(ed);
  add('railing-editable', t('Selection'), t('Make railing editable'), () => attached && makeRailingEditable(ed, attached),
    { reason: noHouse || (attached ? '' : t('Select a deck, terrace, balcony or stair with a railing first')) });
  // #793: a deck's or terrace's steps as a stair of its own
  const stepped = stepsOf(ed, ed.selection);
  add('steps-stair', t('Selection'), t('Make steps a stair'), () => stepped && makeStepsStair(ed, stepped),
    { reason: noHouse || (stepped ? '' : t('Select a deck or terrace with steps first')) });
  add('railing-split', t('Selection'), t('Split railing'), () => rail !== null && splitRailing(ed, rail), { reason: noHouse || (rail !== null ? '' : t('Select a railing first')) });
  add('railing-join', t('Selection'), t('Join railing'), () => rail !== null && joinRailing(ed, rail),
    { reason: noHouse || (rail === null ? t('Select a railing first') : joinable(ed, rail).length ? '' : t('No other railing ends where this one does')) });
  add('whole-house', t('Selection'), t('Show whole house'), () => { exitRoom(ed); }, { key: 'Esc', reason: noHouse || (ed.states.room ? '' : t('No room is isolated')) });
  add('show-all', t('Selection'), t('Show all'), () => actions.showAll(ed), { reason: noHouse || (ed.states.hidden ? '' : t('Nothing is hidden')) });
  // #843: parts of the house, and everything hidden in the view shown again
  add('make-part', t('Selection'), t('Make a part…'), () => void makePart(ed), { reason: noHouse || (ed.selected.length ? '' : t('Select something first')) });
  add('show-everything', t('View'), t('Show everything'), () => showEverything(ed), { reason: noHouse || (anythingHidden(ed) ? '' : t('Nothing is hidden')) });
  let parts: ReturnType<typeof partsOf> = [];
  try { parts = ed.doc ? partsOf(ed.raw) : []; } catch { /* a part list that cannot be read: the check says why */ }
  for (const p of parts) add(`part:${p.id}`, t('Part'), t('Select the part: {name}', { name: p.name }), () => selectPart(ed, p), { words: `${p.name}|${WORDS.part}` });
  // #935: a planned part and what it replaces: today's house or the planned one, and what is selected as what a part replaces
  const states = ed.doc ? ed.states.switching : [], off = ed.states.off.length;
  if (states.length) {
    add('house-today', t('View'), t('Show today’s house'), () => showPlannedHouse(ed, false), { reason: off < states.length ? '' : t('It is shown already') });
    add('house-planned', t('View'), t('Show the planned house'), () => showPlannedHouse(ed, true), { reason: off ? '' : t('It is shown already') });
  }
  for (const p of parts) add(`part-replaces:${p.id}`, t('Selection'), t('Let {name} replace the selection', { name: p.name }), () => replaceSelection(ed, p), { words: `${p.name}|${WORDS['part-replaces']}`, reason: ed.selected.length ? '' : t('Select something first') });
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
  for (const [sel, prefix, label] of [['#theme-choice', 'theme', msg('Theme: {name}')], ['#detail-choice', 'detail', msg('Detail while editing: {name}')], ['#language-choice', 'language', msg('Language: {name}')],
    ['#units-choice', 'units', msg('Units: {name}')], ['#empty-drag', 'empty-drag', msg('Dragging on empty paper: {name}')], ['#grid-step', 'snap', msg('Snap: {name}')]] as const) {
    const select = one<HTMLSelectElement>(sel);
    for (const o of select?.options ?? []) {
      const id = `${prefix}:${o.value}`;
      add(id, t('Settings'), t(label, { name: o.textContent!.trim() }), choose(select!, o.value), { words: `${o.textContent}|${WORDS[id] ?? WORDS[prefix] ?? ''}` });
    }
  }
  for (const id of ['ambient-occlusion', 'drag-any', 'refuse-breaks', 'save-automatically', 'dark-canvas']) {
    const box = one<HTMLInputElement>(`#${id}`)!, label = name(box.parentElement!);
    add(id, t('Settings'), t('Turn on or off: {name}', { name: label }), () => box.click(), { words: `${label}|${WORDS[id] ?? ''}`, ...(id === 'ambient-occlusion' && vp.mode === 'plan' ? { needs: { view: 'floor' as const } } : { reason: box.disabled ? t('Not available here') : '' }) });
  }
  add('reset-panel-layout', t('Settings'), name(one('#reset-panel-layout')!), () => one('#reset-panel-layout')!.click());
  add('help', t('Help'), t('Keyboard shortcuts'), () => toggleHelp(true), { key: key('help') });
  add('lesson', t('Help'), t('Practice lesson'), () => window.dispatchEvent(new Event('home-studio:lesson')));
  for (const id of ['chat', 'tasks']) {             // only where the server offers them
    const b = one<HTMLButtonElement>(`#${id}-button`);
    if (b && !b.hidden) add(id, t('Help'), name(b), () => b.click());
  }
  panelCommands(deps, add);
  return out;
}
