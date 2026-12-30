// How a Home Assistant device can look on the plan (#459): the looks there are to choose from, and which of them
// suit one device, best first, from its domain, device class and the words of its name and entity id (English and
// Swedish). Pure data and functions, shared by the editor, the CLI and MCP placement; the names people read are the
// editor's (src/app/look-chooser.ts).
import type { GuideKind } from './placement-guide.ts';

/** A lamp kind or a device (furniture) shape, with what the placing command needs. */
export interface Look {
  /** `lamp:<lamp kind>`, `device:<name>`, or what the editor makes for a catalogue type or model. */
  id: string;
  /** A lamp: the fitting `lamp.add` draws. */
  lamp?: string;
  /** A device: furniture type, model and device kind (default: the device's own). */
  type?: string;
  model?: string;
  kind?: string;
  /** Width, depth, height in metres: of the ghost, and written to the file when `sized`. */
  size: [number, number, number];
  sized?: boolean;
  /** Its base above the floor. `ceiling`: hung under the ceiling instead. */
  z?: number;
  ceiling?: boolean;
  /** Against a wall, facing into the room: snapped to the nearest one. */
  wall?: boolean;
  /** Stands on the furniture under it, when there is some (core/ops/rest.ts); `z` is for where there is none. */
  rest?: boolean;
  /** The entity keys of the device this look shows the state of (#961): filled in by "Place devices". */
  keys?: readonly string[];
  /** Catalogue thumbnail id (library/thumbs), when one shows it. */
  thumb?: string;
}

type LookDef = Omit<Look, 'id'>;
const lamp = (kind: string, size: Look['size'], o: Partial<LookDef> = {}): LookDef => ({ lamp: kind, size, ...o });
const device = (o: LookDef): LookDef => o;

/** Every look by id. Lamp heights are those the 3D model draws the kind at (src/geom/lamps.ts). */
const DEFS: Record<string, LookDef> = {
  'lamp:ceiling': lamp('ceiling', [0.4, 0.4, 0.08], { ceiling: true, thumb: 'lib:lamp-ceiling-round' }),
  'lamp:spots': lamp('spots', [0.13, 0.13, 0.07], { ceiling: true }),
  'lamp:pendant': lamp('pendant', [0.34, 0.34, 0.32], { z: 1.55, thumb: 'lib:lamp-pendant-dining' }),
  'lamp:chandelier': lamp('chandelier', [0.6, 0.6, 0.3], { z: 1.6 }),
  'lamp:crystal': lamp('crystal', [0.54, 0.54, 0.44], { z: 1.55 }),
  'lamp:floor': lamp('floor', [0.3, 0.3, 1.62], { z: 0, thumb: 'kenney:lampRoundFloor' }),
  'lamp:table': lamp('table', [0.26, 0.26, 0.34], { z: 0.75, rest: true, thumb: 'kenney:lampRoundTable' }),
  'lamp:mushroom': lamp('mushroom', [0.24, 0.24, 0.24], { z: 0.5, rest: true, thumb: 'lib:lamp-mushroom' }),
  'lamp:ball': lamp('ball', [0.24, 0.24, 0.24], { z: 0.6, rest: true, thumb: 'lib:lamp-globe' }),
  'lamp:window': lamp('window', [0.22, 0.22, 0.22], { z: 1.24, thumb: 'lib:lamp-window-dome' }),
  'lamp:candles': lamp('candles', [0.44, 0.07, 0.23], { z: 0.9, rest: true, thumb: 'lib:lamp-candlestick' }),
  'lamp:wall': lamp('wall', [0.18, 0.08, 0.2], { z: 1.7, wall: true, thumb: 'lib:lamp-wall-small' }),
  'lamp:lantern': lamp('lantern', [0.13, 0.13, 0.24], { z: 1.85, wall: true }),
  'lamp:bollard': lamp('bollard', [0.17, 0.17, 0.96], { z: 0 }),
  'lamp:string': lamp('string', [1, 0.09, 0.2], { z: 2.1 }),
  'lamp:spot': lamp('spot', [0.09, 0.09, 0.3], { z: 0, thumb: 'lib:lamp-garden-spot' }),
  'lamp:strip': lamp('strip', [1, 0.03, 0.02], { ceiling: true }),

  'device:tv': device({ kind: 'screen', type: 'tv', size: [1.2, 0.06, 0.675], z: 1, wall: true, thumb: 'tv' }),
  'device:tv-stand': device({ kind: 'screen', type: 'tv', model: 'televisionModern', size: [1.37, 0.26, 0.91], sized: true, z: 0.5, rest: true, wall: true, thumb: 'kenney:televisionModern' }),
  'device:tv-old': device({ kind: 'screen', type: 'tv', model: 'televisionVintage', size: [0.62, 0.4, 0.4], sized: true, z: 0.6, rest: true, thumb: 'kenney:televisionVintage' }),
  'device:monitor': device({ kind: 'screen', type: 'box', model: 'computerScreen', size: [0.59, 0.16, 0.44], sized: true, z: 0.74, rest: true, thumb: 'kenney:computerScreen' }),
  'device:speaker': device({ kind: 'speaker', type: 'speaker', size: [0.12, 0.12, 0.18], z: 0.75, rest: true, thumb: 'speaker' }),
  'device:speaker-shelf': device({ kind: 'speaker', type: 'speaker', model: 'speakerSmall', size: [0.18, 0.16, 0.36], sized: true, z: 0.75, rest: true, thumb: 'kenney:speakerSmall' }),
  'device:speaker-floor': device({ kind: 'speaker', type: 'speaker', model: 'speaker', size: [0.24, 0.24, 1.02], sized: true, z: 0, thumb: 'kenney:speaker' }),
  'device:soundbar': device({ kind: 'speaker', type: 'speaker', size: [0.9, 0.1, 0.07], sized: true, z: 0.6, rest: true, wall: true }),
  'device:radio': device({ kind: 'speaker', type: 'box', model: 'radio', size: [0.41, 0.13, 0.3], sized: true, z: 0.75, rest: true, thumb: 'kenney:radio' }),
  'device:media-box': device({ type: 'box', size: [0.1, 0.1, 0.035], sized: true, z: 0.6, rest: true }),
  'device:receiver': device({ kind: 'speaker', type: 'box', size: [0.43, 0.32, 0.15], sized: true, z: 0.6, rest: true }),
  'device:turntable': device({ kind: 'turntable', type: 'box', size: [0.45, 0.36, 0.12], sized: true, z: 0.75, rest: true }),

  'device:camera': device({ kind: 'camera', type: 'box', size: [0.09, 0.12, 0.09], sized: true, z: 2.2, wall: true }),
  'device:doorbell': device({ kind: 'camera', type: 'box', size: [0.05, 0.03, 0.13], sized: true, z: 1.2, wall: true }),

  'device:radiator': device({ kind: 'heat', type: 'radiator', size: [1, 0.1, 0.6], z: 0, wall: true, thumb: 'radiator' }),
  'device:wall-unit': device({ kind: 'heat', type: 'box', size: [0.8, 0.22, 0.3], sized: true, z: 2, wall: true }),
  'device:thermostat': device({ type: 'box', size: [0.1, 0.03, 0.1], sized: true, z: 1.4, wall: true }),
  'device:water-heater': device({ kind: 'heat', type: 'cylinder', size: [0.55, 0.55, 1.5], sized: true, z: 0 }),
  'device:heat-pump': device({ kind: 'heat', type: 'box', model: 'lib:heat-pump-ground', size: [0.689, 0.624, 1.8], z: 0, thumb: 'lib:heat-pump-ground' }),

  'device:plug': device({ type: 'box', size: [0.08, 0.05, 0.08], sized: true, z: 0.3, wall: true }),
  'device:washer': device({ kind: 'running', type: 'washer', size: [0.6, 0.6, 0.85], z: 0, thumb: 'washer' }),
  'device:dryer': device({ kind: 'running', type: 'washer', model: 'dryer', size: [0.6, 0.6, 0.85], sized: true, z: 0, thumb: 'kenney:dryer' }),
  'device:dishwasher': device({ kind: 'running', type: 'box', model: 'lib:dishwasher-front', size: [0.608, 0.041, 0.76], z: 0, wall: true, thumb: 'lib:dishwasher-front' }),
  'device:coffee': device({ kind: 'running', type: 'box', model: 'kitchenCoffeeMachine', size: [0.28, 0.36, 0.27], sized: true, z: 0.9, rest: true, thumb: 'kenney:kitchenCoffeeMachine' }),
  'device:microwave': device({ kind: 'running', type: 'box', model: 'kitchenMicrowave', size: [0.49, 0.39, 0.31], sized: true, z: 0.9, rest: true, thumb: 'kenney:kitchenMicrowave' }),
  'device:kettle': device({ kind: 'running', type: 'box', model: 'lib:kettle', size: [0.185, 0.15, 0.21], z: 0.9, rest: true, thumb: 'lib:kettle' }),
  'device:fridge': device({ kind: 'fridge', type: 'fridge', size: [0.6, 0.62, 1.85], z: 0, thumb: 'fridge' }),
  'device:ceiling-fan': device({ type: 'box', model: 'ceilingFan', size: [1.14, 1.31, 0.33], sized: true, ceiling: true, thumb: 'kenney:ceilingFan' }),
  'device:fan': device({ type: 'cylinder', size: [0.35, 0.35, 1], sized: true, z: 0 }),
  'device:dehumidifier': device({ kind: 'running', type: 'box', model: 'lib:dehumidifier', size: [0.365, 0.284, 0.63], z: 0, thumb: 'lib:dehumidifier' }),
  'device:vacuum': device({ kind: 'running', type: 'cylinder', size: [0.35, 0.35, 0.1], sized: true, z: 0 }),

  'device:small-box': device({ type: 'box', size: [0.1, 0.05, 0.1], sized: true, z: 1.4, wall: true }),
  'device:siren': device({ type: 'cylinder', size: [0.12, 0.12, 0.08], sized: true, z: 2.1 }),
  'device:panel': device({ kind: 'meter', type: 'box', model: 'lib:electrical-panel', size: [0.154, 0.608, 0.85], z: 0.8, thumb: 'lib:electrical-panel' }),
  'device:ev-charger': device({ kind: 'charger', type: 'box', model: 'lib:ev-charger', sized: true, size: [0.175, 0.28, 0.4], z: 1, thumb: 'lib:ev-charger', keys: ['power', 'soc'] }),
  'device:home-battery': device({ kind: 'battery', type: 'box', model: 'lib:home-battery', sized: true, size: [0.75, 0.15, 1.1], z: 0.3, wall: true, thumb: 'lib:home-battery', keys: ['soc', 'power'] }),
  'device:inverter': device({ kind: 'inverter', type: 'box', model: 'lib:solar-inverter', sized: true, size: [0.45, 0.18, 0.55], z: 1.1, wall: true, thumb: 'lib:solar-inverter', keys: ['power', 'status'] }),
  'device:3d-printer': device({ kind: 'running', type: 'box', model: 'lib:printer-3d', sized: true, size: [0.45, 0.4, 0.48], z: 0.74, rest: true, thumb: 'lib:printer-3d', keys: ['progress', 'remaining', 'status'] }),
  'device:server-rack': device({ kind: 'running', type: 'box', model: 'lib:server-rack', sized: true, size: [0.6, 0.6, 1.2], z: 0, thumb: 'lib:server-rack', keys: ['tags'] }),
  'device:nas': device({ kind: 'running', type: 'box', model: 'lib:nas', sized: true, size: [0.2, 0.23, 0.18], z: 0.75, rest: true, thumb: 'lib:nas', keys: ['tags'] }),
  'device:network-switch': device({ kind: 'running', type: 'box', model: 'lib:network-switch', sized: true, size: [0.44, 0.2, 0.044], z: 0.75, rest: true, thumb: 'lib:network-switch', keys: ['tags'] }),
  'device:ups': device({ kind: 'battery', type: 'box', model: 'lib:ups', sized: true, size: [0.15, 0.38, 0.22], z: 0, thumb: 'lib:ups', keys: ['soc', 'status', 'tags'] }),
  'device:power-meter': device({ kind: 'meter', type: 'box', model: 'lib:electricity-meter', sized: true, size: [0.18, 0.09, 0.27], z: 1.3, wall: true, thumb: 'lib:electricity-meter', keys: ['power'] }),
  'device:car': device({ kind: 'car', type: 'car', model: 'lib:car-electric', size: [2.2, 4.715, 1.55], z: 0, thumb: 'lib:car-electric' }),
  'device:mower': device({ kind: 'mower', type: 'box', model: 'lib:robot-mower', size: [0.61, 0.66, 0.26], z: 0, thumb: 'lib:robot-mower' }),
  'device:mower-dock': device({ kind: 'mower', type: 'box', model: 'lib:robot-mower-dock', size: [0.7, 0.6, 0.35], z: 0, thumb: 'lib:robot-mower-dock' }),
  'device:garden-tap': device({ kind: 'water', type: 'box', model: 'lib:garden-tap', size: [0.725, 0.526, 0.45], z: 0, thumb: 'lib:garden-tap' }),
  'device:valve': device({ kind: 'water', type: 'box', size: [0.12, 0.1, 0.12], sized: true, z: 0.4, wall: true }),
};

export const LOOKS: Readonly<Record<string, Look>> = Object.fromEntries(Object.entries(DEFS).map(([id, d]) => [id, { id, ...d }]));
export const lampLooks = (): Look[] => Object.values(LOOKS).filter((l) => l.lamp);
export const deviceLooks = (): Look[] => Object.values(LOOKS).filter((l) => !l.lamp);

export interface LookQuestion {
  kind: GuideKind;
  /** The device's name, and its entity: id, friendly name and device class. */
  name: string;
  entity: string;
  entityName?: string;
  deviceClass?: string;
  /** A look the entities themselves speak for (a home battery by its capacity): it comes first. */
  hint?: string;
}

/** Lower case words without diacritics (an entity id has `golvlampa` for "Golvlampa" but `vagglampa` for "Vägglampa"). */
const words = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean).join(' ');

/** [whole words or careful compounds, the looks they suggest]; the earlier rule wins. */
type Rule = [RegExp, string[]];
const r = (pattern: string, ...ids: string[]): Rule => [new RegExp(`\\b(?:${pattern})\\b`), ids];
/** Swedish endings of a lamp: lampa, lampan, lampor, lamporna; belysning. */
const LAMPA = '(?:lamp(?:a|an|or|orna)?|belysning(?:en)?|ljus(?:et)?)';

const LAMP_RULES: Rule[] = [
  r(`led ?strips?|led ?slinga[nr]?|led ?list(?:en|er)?|strips?|lightstrips?|light strips?`, 'lamp:strip', 'lamp:string'),
  r(`(?:ljus)?slinga[nr]?|slingor(?:na)?|string lights?|fairy lights?|festoons?`, 'lamp:string', 'lamp:strip'),
  r(`garden spots?|tradgardsspot(?:ar|arna|light)?|spike`, 'lamp:spot', 'lamp:bollard'),
  r(`bollards?|pollare[nr]?|path lights?`, 'lamp:bollard', 'lamp:spot'),
  r(`lanterns?|lykta[n]?|lyktor(?:na)?|porch|fasad${LAMPA}?|ytter${LAMPA}|outdoor wall`, 'lamp:lantern', 'lamp:wall'),
  r(`wall (?:lamps?|lights?)|vagg${LAMPA}|sconces?`, 'lamp:wall'),
  r(`\\w*spot(?:s|ar|arna|en|light|lights|lamp(?:a|an|or|orna)?)?|downlights?|infall(?:d|da) \\w+`, 'lamp:spots', 'lamp:spot'),
  r(`floor (?:lamps?|lights?)|golv${LAMPA}|standing (?:lamps?|lights?)|uplights?|uplighter`, 'lamp:floor'),
  r(`dining|matbord\\w*|koksbord\\w*`, 'lamp:pendant', 'lamp:chandelier'),
  r(`(?:table|desk|bedside|night) (?:lamps?|lights?)|(?:bord|bords|skrivbord|skrivbords|sang|natt|nattduksbords)${LAMPA}|desk|bedside|skrivbord(?:et)?|nattduksbord(?:et)?`, 'lamp:table', 'lamp:floor'),
  r(`crystal|kristall\\w*`, 'lamp:crystal', 'lamp:chandelier'),
  r(`chandeliers?|\\w*ljuskron(?:a|an|or|orna)`, 'lamp:chandelier', 'lamp:crystal'),
  r(`pendants?|hanging|pendel\\w*|tak${LAMPA}`, 'lamp:pendant', 'lamp:ceiling'),
  r(`candles?|candlestick|\\w*ljusstake[n]?|\\w*ljusstakar(?:na)?|ljusbrygga[n]?|advent\\w*`, 'lamp:candles', 'lamp:table'),
  r(`mushroom|svamp\\w*`, 'lamp:mushroom', 'lamp:table'),
  r(`globe|ball|klot\\w*|glob(?:en|lamp\\w*)?`, 'lamp:ball', 'lamp:table'),
  r(`window|fonster(?:${LAMPA}|et)?`, 'lamp:window', 'lamp:table'),
  r(`star|\\w*stjarn(?:a|an|or|orna)`, 'lamp:window', 'lamp:table'),
  r(`ceiling|plafond\\w*|taket`, 'lamp:ceiling', 'lamp:pendant'),
  r(`wall|vaggen`, 'lamp:wall'),
];
const COMMON_LAMPS = ['lamp:ceiling', 'lamp:pendant', 'lamp:floor', 'lamp:table', 'lamp:wall'];
/** A switch whose name says it lights something: a lamp on a plug or a relay. */
const LIGHTS = /\b(?:\w*lamp(?:a|an|or|orna|s)?|lights?|\w*belysning(?:en)?)\b/;

/** Streaming pucks: a small box, not the TV they are plugged into. */
const STREAMER = r(`chromecast|apple ?tv|fire ?tv(?: stick)?|roku|shield|google ?tv (?:streamer|dongle)`, 'device:media-box', 'device:tv', 'device:tv-stand');
const MEDIA_RULES: Rule[] = [
  STREAMER,
  r(`sound ?bar(?:s|en)?|beam|playbar`, 'device:soundbar', 'device:speaker-shelf'),
  r(`receiver(?:n)?|amp(?:lifier)?|forstarkare[n]?|avr`, 'device:receiver', 'device:speaker-floor'),
  r(`turntable|record player|vinyl|skivspelare[n]?`, 'device:turntable', 'device:receiver'),
  r(`radio(?:n)?`, 'device:radio', 'device:speaker'),
  r(`floor speakers?|golvhogtalare[n]?`, 'device:speaker-floor', 'device:speaker-shelf'),
  r(`homepod|nest (?:mini|audio)|google home|echo(?: dot)?|sonos (?:one|roam|move)`, 'device:speaker', 'device:speaker-shelf'),
  r(`sonos|speakers?|\\w*hogtalare[n]?|hogtalarna`, 'device:speaker', 'device:speaker-shelf', 'device:speaker-floor'),
  r(`monitor|computer|pc|dator(?:n|skarm(?:en)?)?|skarm(?:en)?|display|nest hub`, 'device:monitor', 'device:tv'),
  r(`tv|television|teve(?:n)?|projector|projektor(?:n)?`, 'device:tv', 'device:tv-stand', 'device:tv-old'),
];

const RUNNING_RULES: Rule[] = [
  r(`dish ?washer|diskmaskin(?:en)?`, 'device:dishwasher'),
  r(`dryer|tumble\\w*|torktumlare[n]?|torkskap(?:et)?`, 'device:dryer', 'device:washer'),
  r(`washer|washing(?: machine)?|tvattmaskin(?:en)?|tvatten`, 'device:washer', 'device:dryer'),
  r(`coffee(?: maker| machine)?|espresso|kaffe\\w*`, 'device:coffee'),
  r(`microwave|micro|mikro(?:n|vagsugn(?:en)?)?`, 'device:microwave'),
  r(`kettle|vattenkokare[n]?`, 'device:kettle'),
  r(`fridge|refrigerator|freezer|kylskap(?:et)?|kyl|frys(?:en|box(?:en)?)?`, 'device:fridge'),
  r(`ceiling fan|takflakt(?:en)?`, 'device:ceiling-fan', 'device:fan'),
  r(`dehumidifier|avfuktare[n]?`, 'device:dehumidifier'),
  r(`vacuum|dammsugare[n]?`, 'device:vacuum'),
  r(`fan|flakt(?:en)?`, 'device:fan', 'device:ceiling-fan'),
  r(`ev|charger|wallbox|laddbox(?:en)?|laddare[n]?`, 'device:ev-charger'),
  r(`heater|radiator(?:n|er)?|element(?:et)?`, 'device:radiator'),
  r(`tv|television`, 'device:tv', 'device:media-box'),
];

const METER_RULES: Rule[] = [
  r(`ev|charger|wallbox|laddbox(?:en)?|laddare[n]?`, 'device:ev-charger'),
  r(`car|bil(?:en)?`, 'device:car'),
  r(`home ?batter\w*|powerwall|\w*batteri(?:et|er|erna)?|batter(?:y|ies)`, 'device:home-battery'),
  r(`\w*inverter[sn]?|\w*vaxelriktar\w*`, 'device:inverter'),
  r(`electrical panel|fuse ?box|elcentral(?:en)?`, 'device:panel'),
  r(`\w*elmatare[n]?|p1|meter`, 'device:power-meter', 'device:panel'),
  r(`siren(?:en)?`, 'device:siren'),
  r(`thermostat|termostat(?:en)?`, 'device:thermostat'),
];

/** The things of a home lab (#971), by the words their integrations use; asked for appliances and for plain devices. */
const TECH_RULES: Rule[] = [
  r(`3d ?printers?|\\w*printer[n]?|\\w*skrivare[n]?|octoprint|bambu|prusa`, 'device:3d-printer'),
  r(`ups(?:en)?|avbrottsfri\\w*`, 'device:ups'),
  r(`nas(?:en)?`, 'device:nas'),
  r(`network switch|natverksswitch(?:en)?|poe switch|ethernet switch`, 'device:network-switch'),
  r(`rack(?:et)?|server ?rack|serverskap(?:et)?|server(?:n)?`, 'device:server-rack'),
];

const matching = (rules: Rule[], text: string) => rules.filter(([p]) => p.test(text)).flatMap(([, ids]) => ids);

/** The looks that fit a device, best first; empty for what is drawn as a symbol only (sensors, contacts) or as
 *  itself (a garage door). The first is what placing takes when nobody chooses. */
export function suggestLooks(q: LookQuestion): Look[] {
  const domain = q.entity.split('.')[0]!, dc = q.deviceClass ?? '';
  // the words of the device's and the entity's names; the domain of the id is not a word
  const text = [q.name, q.entityName ?? '', q.entity.slice(domain.length + 1)].map(words).join(' | ');
  let ids: string[];
  switch (q.kind) {
    case 'lamp': ids = [...matching(LAMP_RULES, text), ...COMMON_LAMPS]; break;
    case 'screen': case 'speaker': {
      const named = matching(MEDIA_RULES, text);
      const byClass = dc === 'tv' ? ['device:tv', 'device:tv-stand', 'device:tv-old']
        : dc === 'receiver' ? ['device:receiver', 'device:speaker-floor'] : dc === 'speaker' ? ['device:speaker', 'device:speaker-shelf', 'device:speaker-floor'] : [];
      // a streamer's name says more than the class its integration gives it, else the class goes first
      const first = STREAMER[0].test(text) ? [...named, ...byClass] : dc === 'tv' ? [...byClass, ...named.filter((id) => id === 'device:monitor'), ...named] : dc ? [...named.filter((id) => id === 'device:soundbar' || id === 'device:turntable' || id === 'device:radio'), ...byClass, ...named] : [...named, ...byClass];
      ids = [...first, ...(q.kind === 'screen' ? ['device:tv', 'device:tv-stand', 'device:monitor'] : ['device:speaker', 'device:speaker-shelf', 'device:speaker-floor', 'device:soundbar', 'device:tv'])];
      break;
    }
    case 'camera': ids = [...matching([r(`door ?bell|ringklocka[n]?|dorrklocka[n]?`, 'device:doorbell')], text), ...(dc === 'doorbell' ? ['device:doorbell'] : []), 'device:camera', 'device:doorbell']; break;
    case 'heat': {
      const named = matching([
        r(`water heater|varmvattenberedare[n]?|beredare[n]?|boiler`, 'device:water-heater'),
        r(`ground source|bergvarme\\w*|markvarme\\w*`, 'device:heat-pump'),
        r(`ac|air ?con(?:ditioner|ditioning)?|luftvarmepump(?:en)?|heat pump|varmepump(?:en)?`, 'device:wall-unit', 'device:heat-pump'),
        r(`thermostat|termostat(?:en)?`, 'device:thermostat'),
      ], text);
      ids = [...(domain === 'water_heater' ? ['device:water-heater'] : []), ...named, 'device:radiator', 'device:thermostat', 'device:wall-unit', 'device:water-heater', 'device:heat-pump'];
      break;
    }
    case 'running': {
      const byDomain = domain === 'vacuum' ? ['device:vacuum'] : domain === 'fan' ? ['device:fan', 'device:ceiling-fan'] : domain === 'humidifier' ? ['device:dehumidifier'] : [];
      const lit = domain === 'switch' && LIGHTS.test(text) ? [...matching(LAMP_RULES, text), 'lamp:floor', 'lamp:table', 'lamp:ceiling'] : [];
      const named = matching([...TECH_RULES, ...RUNNING_RULES], text);
      // a fan's or a vacuum's words refine its domain (a ceiling fan), a switch's say what is on it
      ids = [...(q.hint ? [q.hint] : []), ...lit, ...named.filter((id) => !byDomain.length || byDomain.includes(id)), ...byDomain, ...(byDomain.length ? [] : named), 'device:plug', 'device:washer', 'device:fan'];
      break;
    }
    case 'meter': {
      const byDomain = domain === 'siren' ? ['device:siren'] : [];
      ids = [...(q.hint ? [q.hint] : []), ...byDomain, ...matching([...TECH_RULES, ...METER_RULES], text), 'device:small-box', 'device:panel', 'device:siren'];
      break;
    }
    case 'mower': ids = [...matching([r(`dock|station(?:en)?|laddstation(?:en)?`, 'device:mower-dock')], text), 'device:mower', 'device:mower-dock']; break;
    case 'water': ids = [...matching([r(`garden|tap|hose|tradgard\\w*|kran(?:en)?|utekran\\w*|slang\\w*|irrigation|bevattning\\w*`, 'device:garden-tap')], text), 'device:valve', 'device:garden-tap']; break;
    default: return [];
  }
  return [...new Set(ids)].slice(0, 6).map((id) => LOOKS[id]!);
}

const techLook = (model: unknown): Look | undefined => (typeof model === 'string' ? Object.values(LOOKS).find((l) => l.keys && l.model === model) : undefined);
/** What a linked piece drawn as this model is, for the technical things (#981): a home battery's is 'battery'. */
export const pieceKind = (model: unknown): string | undefined => techLook(model)?.kind;

/** The kinds that show entity keys whatever they are drawn as. */
const KIND_KEYS: Record<string, readonly string[]> = { battery: ['soc', 'power'], charger: ['power', 'soc'], inverter: ['power', 'status'] };
const TECH_KEYS = ['soc', 'power', 'progress', 'remaining', 'status'];

/** The entity fields Properties shows for a placed thing (#981), and whether it takes readings (`tags`). Nothing for
 *  a thing that is no technical one and has no readings. A look's keys go before its kind's: a UPS has no power
 *  field of its own, its draw is not the battery's charging. */
export function techFields(thing: { model?: unknown; kind?: unknown; tags?: unknown; [k: string]: unknown }): { keys: string[]; tags: boolean } {
  const own = techLook(thing.model)?.keys ?? (Object.hasOwn(KIND_KEYS, String(thing.kind)) ? KIND_KEYS[String(thing.kind)] : undefined);
  if (!own && !Array.isArray(thing.tags)) return { keys: [], tags: false };
  return { keys: TECH_KEYS.filter((k) => own?.includes(k) || thing[k] !== undefined), tags: true };
}
