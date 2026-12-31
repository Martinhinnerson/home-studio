// The command list (#576): `--help` shows the everyday commands and the rest by group, one line a group; `help <command>`
// and `help --all` give the usage lines. Every command main.ts runs is in exactly one group (test/cli-help.test.ts).
import { distance } from '../core/unrecognized.ts';

/** The everyday commands, in the order of an agent's loop (docs/agent-guide.md). */
export const EVERYDAY: Record<string, string> = {
  inspect: 'what is in the house: a summary, then rows by floor, kind or id',
  query: 'questions about space: contents, near, clearance, violations, ground',
  edit: 'change the house with a batch of operations (a dry run unless --write)',
  preview: 'draw the house to a PNG',
  check: 'load and validate: warnings and build errors',
  build: 'house.glb, twin.json and building.json',
  certainty: 'which measurements are confirmed or guessed',
  health: 'every warning and problem in one report',
  new: 'a new house from a template',
};

export const GROUPS: Record<string, string[]> = {
  everyday: Object.keys(EVERYDAY),
  change: ['do', 'propose', 'recipe', 'building', 'confirm', 'guess', 'unmark', 'alt', 'trial', 'snapshot', 'timeline', 'renovation'],
  files: ['import', 'templates', 'project', 'pack', 'unpack', 'assets', 'relink', 'library', 'materials', 'palette', 'style', 'convert', 'migrate'],
  look: ['photo', 'film', 'find', 'related', 'dimensions', 'constraints', 'collection', 'marks', 'views', 'annotations', 'schedule', 'confidence', 'completeness', 'rules', 'tour', 'cost'],
  drawings: ['drawing', 'drawings', 'sheets', 'section', 'elevation', 'profile', 'handbook', 'share', 'seasons'],
  ground: ['terrain', 'register', 'import-parcel', 'geo', 'site', 'cutfill', 'foundation', 'runoff', 'suggest-walls'],
  analysis: ['quantities', 'kitchen', 'heatloss', 'feasible', 'sun', 'solar', 'lighting', 'audio', 'coverage', 'mesh', 'electrical', 'hidden', 'garden'],
  records: ['measure', 'capture', 'replace', 'history', 'inventory', 'records', 'notes', 'card-info', 'task'],
  'home-assistant': ['entities', 'sensors', 'place-guide', 'commission', 'drift', 'ha', 'publish', 'troubleshoot', 'playback', 'investigate', 'automation', 'scenario'],
  agents: ['mcp'],
};

/** Other names a command goes by. */
export const ALIASES: Record<string, string> = { feasibility: 'feasible' };
/** Commands without a --help of their own: their usage lines here are it. */
export const NO_HELP = new Set(['check', 'build', 'convert', 'migrate', 'library', 'ha']);

export const USAGE: Record<string, string> = {
  edit: `  home-studio edit    <house.yaml> [--expect REV] [--dry-run | --write] < batch.json`,
  do: `  home-studio do      <house.yaml> <centre-window|against|match-pad> ...  (do --help)`,
  propose: `  home-studio propose <house.yaml> <create|list|show|check|accept|reject|undo> ...  (propose --help)`,
  recipe: `  home-studio recipe  <list|show|run>  (kitchen, bathroom, stairs, terrace, garage, room devices, measured floor; recipe --help)`,
  building: `  home-studio building import <house.yaml> <other.yaml | --template ID> --name NAME [--at x,y] [--rot deg] [--keep-entities] [--id-prefix p] [--building B] [--dry-run]  (building --help)
  home-studio building source <house.yaml> <building>  (the file a placed building came from: current, changed or missing)
  home-studio building refresh <house.yaml> <building> [--dry-run] [--expect REV]  (bring that file's changes in)`,
  register: `  home-studio register <house.yaml> --control "x,y=E,N" ...   (register --help)`,
  geo: `  home-studio geo     account  (what your Lantmäteriet account can give)
  home-studio geo     <house.yaml> <show|set|from-registration|fit|fetch-context|fetch-boundary|fetch-heights|fetch-photo>  (place it on the map, neighbours, the property line, ground heights and an aerial photo from OSM, Lantmäteriet or Copernicus; geo --help)`,
  site: `  home-studio site    <house.yaml> within --building <osm way id | lat,lon> | --size WxD | --outline JSON [--floors N] [--on-floor N] [--floor-height M] [--roof flat|gable|hip] [--write]  (the building an apartment is in; site within --help)
  home-studio site    trees <house.yaml> --chm file.tif [--osm file.geojson] [--min-height 3] [--replace-guessed] [--write] [--json]  (trees from a canopy height raster and OpenStreetMap; site --help)`,
  terrain: `  home-studio terrain import <house.yaml> <file> --origin E,N  (terrain --help)`,
  preview: `  home-studio preview <house.yaml> --out view.png [--floor ID] [--focus UID] [--view iso|plan] [--floor site --underlay] [--fast] [--profile draft|studio|presentation]\n                         [--states FILE [--shot WHAT ...]]  (the dashboard card on made-up states)\n                         [--compare VIEW [--blend]]  (a saved view's photo beside the model)`,
  photo: `  home-studio photo   <house.yaml> --out picture.png [--view ID | --camera x,y,z --target x,y,z | --building NAME] [--date D --time HH:MM] [--fast]  (a realistic picture, on a Mac with Apple silicon; once first: photo setup; photo --help)`,
  film: `  home-studio film    <house.yaml> --out film.mp4 [--path ID | --tour] [--quick] [--dry-run] [--title T --text T] [--captions rooms|views]  (a saved walkthrough as a film, doors open; film --help)`,
  marks: `  home-studio marks   <legend.marks.json...> [--house house.yaml] [N...]  (what the numbers on a marked preview are)`,
  inspect: `  home-studio inspect <house.yaml> [filters]  (inspect --help for examples)`,
  query: `  home-studio query   <house.yaml> <contents|near|clearance|violations|ground|profile> ...  (query --help)`,
  find: `  home-studio find    <house.yaml> "west-facing open windows" [--snapshot f.json] [--json]  (spatial language, EN/SV; find --help)`,
  constraints: `  home-studio constraints <house.yaml> [--json]  (kept relationships: centred windows, gaps, terrace offsets, parallel walls, stair alignment, wanted room areas; add/release with edit ops constraint.add/remove)`,
  dimensions: `  home-studio dimensions <house.yaml> [--json]  (saved dimensions on walls, openings, rooms; broken ones flagged; edit ops dimension.add/set/remove)`,
  collection: `  home-studio collection <house.yaml> list|save|show|preview|confirm|authorize   saved dynamic collections (collection --help)`,
  palette: `  home-studio palette <import|list|search|remove> ...  (palette --help)`,
  materials: `  home-studio materials <house.yaml> [--search q] [--kind K] [--used] [--usage ID] [--swatch ID -o f.png]  (catalogue; materials --help)`,
  new: `  home-studio new     <Name.hstudio|house.yaml> [--template villa] [--width 10 --depth 8 --storeys 2 --roof gable --bedrooms 3 ...]  (new --help)`,
  import: `  home-studio import  <plan.lhzd|kitchen.bmproj> <Name.hstudio|house.yaml> [--name NAME] [--force] [--dry-run]  (a new house from a Live Home 3D or kitchen planner project; import --help)`,
  templates: `  home-studio templates [--json]  (villa, two-storey, one-and-a-half, hillside, apartment, cottage, small-cottage, garage, empty and their parameters)`,
  project: `  home-studio project migrate <house.yaml> [--to Name.hstudio] [--dry-run] [--move] | unmigrate <Name.hstudio> [--to DIR]`,
  pack: `  home-studio pack    <house.yaml|folder> [--out x.hstudio] [--for someone-else|myself] [--private] [--history] [--location]`,
  assets: `  home-studio assets  <house.yaml> [--json]`,
  sensors: `  home-studio sensors <house.yaml> list|preview [--snapshot f.json] [--json]  (user-defined spatial sensors, O5)`,
  style: `  home-studio style   <list|show|apply>  (ready-made home styles: recolour a house's walls, floors, kitchen and textiles; style --help)`,
  kitchen: `  home-studio kitchen <house.yaml> [--run NAME] [--floor ID] [--json]  (the parts list of each kitchen run: cabinets, worktop and plinth; kitchen --help)`,
  quantities: `  home-studio quantities <house.yaml> [--room R] [--alternative A] [--shopping] [--json|--csv]  (floor, wall paint, ceiling, skirting, items per room with prices: and a shopping list; quantities --help)`,
  heatloss: `  home-studio heatloss <house.yaml> [--room R] [--outdoor -18] [--indoor 21] [--ach 0.5] [--history f.json] [--json]  (heat loss per room: W, W/m², share per element, assumed U-values; heatloss --help)`,
  cost: `  home-studio cost    <house.yaml|house.glb> [--profile phone|tablet|desktop] [--compare] [--json] [--frame]  (draw calls, triangles, textures vs device budgets; cost --help)`,
  entities: `  home-studio entities <house.yaml> [--snapshot f.json] [--target dir:<path>] [--json]  (opt-in HA entities the house exposes, K8)`,
  publish: `  home-studio publish <house.yaml> plan|apply --approve HASH|rollback|status --target dir:<path>  (matched model + viewer; publish --help)`,
  measure: `  home-studio measure <house.yaml> start|next|record <target> <value>|fill <file|-> [--dry-run]|skip|status|apply [--dry-run]  (guided measurement session in <house>.measure.yaml)`,
  certainty: `  home-studio certainty <house.yaml> [--floor F] [--json]  (confirmed / guessed / unmarked measurements; what to measure next)`,
  confidence: `  home-studio confidence <house.yaml> [--floor F] [--top N] [--json]  (share of wall lengths/heights/openings confirmed or measured, with denominators; most uncertain geometry)`,
  confirm: `  home-studio confirm <house.yaml> <id> <q,q|all> [--dry-run]  (a person measured it; certainty --help)
  home-studio confirm <house.yaml> <element>  (a device confirmed in its place; replace --help)`,
  replace: `  home-studio replace <house.yaml> <element> --entity light.new [--date D] [--note T]  (a device replaced in a fixture's place; replace --help)`,
  inventory: `  home-studio inventory due <house.yaml> [--within 90d]  (warranties ending, services due)`,
  records: `  home-studio records <house.yaml> list|show <id>|set <id> key=value...|orphans [--json]  (private object records in <house>.records.yaml)`,
  mcp: `  home-studio mcp     <project folder> [--write] [--hide-ha]  (MCP server on stdio, docs/mcp.md)`,
  drift: `  home-studio drift   <house.yaml> --snapshot f.json [--target dir:<path>|--manifest m.json] [--json]  (model vs HA vs deployed build)`,
  completeness: `  home-studio completeness <house.yaml> --snapshot f.json [--json]  (how complete the model is as a twin of the home; ha: none marks uninstrumented)`,
  related: `  home-studio related <house.yaml> <id|name> [--snapshot f.json] [--json]  (physical, logical and automation neighbours of a room, thing, entity or device)`,
  health: `  home-studio health  <house.yaml> [--snapshot f] [--since REV] [--json]`,
  rules: `  home-studio rules   <house.yaml> [--json] | --list  (check against the design rules, as Check the house in the editor; change one with rule.set)`,
  tour: `  home-studio tour    <house.yaml> [-o DIR] [--json] [--max N] [--ignore ids] [--no-images]  (ranked defects with thumbnails)`,
  troubleshoot: `  home-studio troubleshoot <house.yaml> --snapshot f.json [--json]  (unavailable/stale/low-battery devices: where, observations, likely causes)`,
  views: `  home-studio views <house.yaml> list | export-path <id> [--fps 30] [--json]  (saved views and walkthrough keyframes, views --help)`,
  annotations: `  home-studio annotations <house.yaml> [list|show <id>] [--all] [--json]  (the owner's circles, arrows and notes with their targets, annotations --help)`,
  electrical: `  home-studio electrical <house.yaml> [--max-points 10] [--json]  (circuits: points, lamps, switch links; warnings; plan: drawing --electrical)`,
  section: `  home-studio section <house.yaml> <id> [-o f.pdf] [--scale 1:50]  (measured section)`,
  profile: `  home-studio profile <house.yaml> --from x,y --to x,y [-o f.svg]  (ground height along a line: paths, walls, buildings)`,
  sheets: `  home-studio sheets  <house.yaml> -o set.pdf  (the sheets: list, views at fixed scales; sheets --help)`,
  share: `  home-studio share   <house> --out DIR [--single-file] [--name TEXT]  (a read-only 3D view to send: no editing, no private details)`,
  handbook: `  home-studio handbook <house.yaml> -o DIR [--pdf f.pdf] [--copy contractor]  (house handbook, HTML + PDF)`,
  lighting: `  home-studio lighting <house.yaml> [--floor F] [--room R] [--plane 0.8] [--json]  (room lux min/avg/max/uniformity from lamps with lumens, advisory targets)`,
  feasible: `  home-studio feasible <house.yaml> island --room R --size 2.0x0.9 [--clearance 1.1] | widen-door <opening id> --width 1.0 | layouts --room R [--pick N --write|--keep NAME] | --compare altA,altB [--json]  (renovation feasibility, feasible --help)`,
  cutfill: `  home-studio cutfill <from.yaml> <to.yaml> [--boundary "x,y;..."] [--step M] [--json]  (cut and fill m³, cutfill --help)`,
  ha: `  home-studio ha sync <house.yaml> --from old.json --to new.json [--json | --ops]  (renamed/moved/removed/new HA entities, proposed rebinds; ha sync --help)
  home-studio ha status <project|house.yaml> [--json]  (one answer: this computer, HA's draft, what is published, and which is newest; ha status --help)
  home-studio ha draft <project|house.yaml> status|pull|push|merge|changes [--force] [--replace-files] [--dry-run] [--write] [--out FILE] [--json]  (keep the project, its pictures and models, and HA's Studio draft in step; merge combines both; changes writes HA's edits as an edit batch; never publishes; ha draft --help)`,
  'place-guide': `  home-studio place-guide <house.yaml> --snapshot f list|next|skip <id>|unskip <id>|place <id> --at x,y [--floor f]  (HA devices not yet in the house, room by room; place-guide --help)`,
  notes: `  home-studio notes   list [--shots DIR]|done <N> "text"|ask <N> "text" --register register.json | --todo todo.x  (wishes left in the viewer; notes --help)`,
  'card-info': `  home-studio card-info list|set|remove [<id>] --register house  (properties and links the card shows for a door, window or floor; card-info --help)`,
  commission: `  home-studio commission <house.yaml> --snapshot f [--json] [--approve id,id|--approve-all-above 0.8] [--dry-run]  (commission --help)`,
  runoff: `  home-studio runoff  <house.yaml> [--step M] [--json]  (slope, downhill flow, depressions, doors at risk from runoff)`,
  'suggest-walls': `  home-studio suggest-walls <house.yaml> [--max-slope PCT] [--accept id|all] [--json]  (steep ground beside pads/paths: suggested retaining walls, preview by default)`,
  foundation: `  home-studio foundation <house.yaml> [--building NAME] [--compare slab,piers] [--json]  (house meets sloping ground: exposed height, cut/fill, door thresholds, piers)`,
  automation: `  home-studio automation <house.yaml> <list|new|show|explain|resolve|simulate|install> [name]  (automations drafted by place; automation --help)`,
  scenario: `  home-studio scenario <house.yaml> [name|file] [--automations f.yaml] [--json] | --list  (automations vs synthetic arrival, leak, outage...; simulated)`,
  schedule: `  home-studio schedule <house.yaml> [rooms|finishes|openings|items|all] [--csv f] [--html f]  (room, finish, opening and item schedules, printable page, schedule --help)`,
  garden: `  home-studio garden  list <house.yaml> [--json]  (everything planted: which plant, variety, planting date, how many and in which bed)
  home-studio garden  calendar <house.yaml> [--bed <name|uid>] [--json]  (the garden's year: when each plant flowers, has leaf colour, berries or winter interest, bed by bed)
  home-studio garden  gaps <house.yaml> [--json]  (the weeks when a bed or the whole garden has nothing in bloom, or nothing to look at)
  home-studio garden  fit <house.yaml> [--bed <name|uid>] [--json]  (does each plant fit its place: growing zone, sun, soil, moisture and room when grown)
  home-studio garden  kitchen <house.yaml> [--year YYYY] [--bed <name|uid>] [--json] | sow [--date DATE] [--json]  (the vegetable beds' year with crop rotation; what can be sown or planted out now)
  home-studio garden  tasks <house.yaml> [--from DATE] [--to DATE] [--bed NAME] [--year [YYYY]] [--json]  (what to prune, feed, divide and water, and when)
  home-studio garden  done <house.yaml> <task-ref> [--skip] | observe <house.yaml> <thing|plant> <what>  [--date DATE] [--note TEXT] [--dry-run]  (the private garden journal)`,
  hidden: `  home-studio hidden <house.yaml> list [--floor F]|at <wall-id> <along> <height> [--clearance m]|section <wall-id> [--json]  (hidden wiring, pipes, studs; drill check)`,
  sun: `  home-studio sun     <house.yaml> [--date YYYY-MM-DD] [--lat N --lon E] [--north DEG] [--json]  (hours of direct sun per window; --beds: per garden bed and lawn, by month)`,
  solar: `  home-studio solar   <house.yaml> [--date YYYY-MM-DD] [--lat N --lon E] [--north DEG] [--json]  (what shades the solar panels, and what a clear sky would give)`,
  seasons: `  home-studio seasons <house.yaml> -o sheet.png [--all] [--date-time ISO ...]  (simulated seasons side by side, one camera)`,
  capture: `  home-studio capture <house.yaml> import <scan.json|plan.csv>|trace|list|confirm <id> [value]|adopt  (assisted capture: suggestions from a room scan, a measured plan or the walls in an underlay picture, adopted as an alternative)`,
  snapshot: `  home-studio snapshot <house> [create --name N|list|diff <id>|restore <id> [--to P]|prune --keep N]  (named snapshots, restore as a copy)`,
  alt: `  home-studio alt create|edit|list|compare|show|adopt|apply-preview|rename|duplicate <house.yaml> ...  (design alternatives against a base revision, compare, adopt; --building: designs of one detached building; --look: colours, materials and furniture pieces only)`,
  timeline: `  home-studio timeline <house.yaml> [--at 2031-06 [-o plan.png|.glb]]  (dated past and planned changes; the house at a date; timeline --help)`,
  trial: `  home-studio trial run|compare|list|adopt|propose|discard <house.yaml> <set> ...  (isolated layout trials from one revision: compare clearance, collisions, storage, structure)`,
  coverage: `  home-studio coverage <house.yaml> [--floor F] [--kind motion|camera] | --tech wifi|zigbee|thread|radio [--measured f.json] [--png out] [--json]  (sensor/camera coverage; Wi-Fi/Zigbee/Thread signal through walls, mesh routes)`,
  mesh: `  home-studio mesh <house.yaml> [--from map.json] [--snapshot ha.json] [--place ADDRESS=ID] [--remove] [--json]  (the real Zigbee links from a saved Zigbee2MQTT or ZHA map, kept beside the house; never starts a scan)`,
  audio: `  home-studio audio <house.yaml> [--room R] [--states f.json] [--json]  (speakers and listening positions: angles, distances, blocked paths)`,
  task: `  home-studio task    <list|show|add|take|note|done|drop|next> ...  (task --help)`,
  investigate: `  home-studio investigate <house.yaml> --history f.json [--traces f.json] why <entity> [--at ISO] | room <R> --from ISO --to ISO [--json]  (K7: recorded vs inferred causes)`,
  playback: `  home-studio playback <history.json> [--at TIME] [--tz ZONE] [--changes] [--json]  (read-only replay, playback --help)`,
  check: `  home-studio check   <house.yaml> [--strict]`,
  build: `  home-studio build   <house.yaml> [--out DIR] [--register register.json] [--strict] [--ifc [--ha-names]] [--share] [--profile phone|tablet]   (+ sun.json with ha_entities.sun)`,
  library: `  home-studio library [--json]   (materials and furniture types, for ha-home-studio)`,
  convert: `  home-studio convert <house3d.yaml> [--out house.yaml]`,
  migrate: `  home-studio migrate <house.yaml> [--write]   (an older file to the current form: the roofs onto the roof level; prints it without --write)`,
  'import-parcel': `  home-studio import-parcel <house.yaml> <outline>  (register --help)`,
  unpack: `  home-studio unpack  <x.hstudio> [--out DIR] [--force]`,
  relink: `  home-studio relink  <house.yaml> --from X --to Y [--dry-run]`,
  elevation: `  home-studio elevation <house.yaml> <wall> [-o f.pdf] [--scale 1:50]  (wall elevation)`,
  guess: `  home-studio guess   <house.yaml> <id> <q,q|all> [--dry-run]  (mark a measurement as an estimate; certainty --help)`,
  unmark: `  home-studio unmark  <house.yaml> <id> <q,q|all> [--dry-run]  (remove the mark; certainty --help)`,
  history: `  home-studio history <house.yaml> <element>  (what has been installed there; replace --help)`,
  renovation: `  home-studio renovation <house.yaml> --alt NAME [--json]  (what an alternative demolishes, keeps and builds)`,
  drawing: `  home-studio drawing <house.yaml> --out FILE.svg|.png|.pdf|.dxf [--floor ID|site]  (one scaled drawing; drawing --help)`,
  drawings: `  home-studio drawings <house.yaml> --pdf OUT.pdf [--paper A3|A4] [--scale 50]  (a page per floor; drawings --help)`,
};

export const isCommand = (cmd: string): boolean => Object.hasOwn(USAGE, cmd) || Object.hasOwn(ALIASES, cmd);

const FOLDER_NOTE = 'A project folder (Name.hstudio/ with project.yaml) can stand wherever <house.yaml> does.';

export const usageOf = (cmd: string): string => `usage:\n${USAGE[ALIASES[cmd] ?? cmd]}\n${FOLDER_NOTE}`;

export function overview(): string {
  const width = Math.max(...Object.keys(EVERYDAY).map((c) => c.length));
  return [
    'usage: home-studio <command> ...',
    'Everyday commands:',
    ...Object.entries(EVERYDAY).map(([c, what]) => `  ${c.padEnd(width)}  ${what}`),
    'More commands, by group:',
    ...Object.entries(GROUPS).filter(([g]) => g !== 'everyday').map(([g, list]) => `  ${g}: ${list.join(' ')}`),
    'home-studio help <command> (or <command> --help) for one command; home-studio help --all lists every usage.',
    FOLDER_NOTE,
  ].join('\n');
}

export function everything(): string {
  return ['usage:', ...Object.entries(GROUPS).map(([g, list]) => `${g}:\n${list.map((c) => USAGE[c]).join('\n')}`), FOLDER_NOTE].join('\n');
}

/** The commands close to a word that is none. */
export function unknownText(word: string): string {
  const names = [...Object.keys(USAGE), ...Object.keys(ALIASES)];
  const near = names.map((n) => ({ n, d: distance(word, n) })).filter(({ n, d }) => d <= Math.min(2, word.length - 1) || (word.length >= 3 && n.startsWith(word)))
    .sort((a, b) => a.d - b.d).slice(0, 3).map((x) => x.n);
  const hint = near.length ? `; did you mean ${near.map((n) => `'${n}'`).join(' or ')}?` : '';
  return `unknown command '${word.slice(0, 60)}'${hint}\nhome-studio --help lists the commands.`;
}
