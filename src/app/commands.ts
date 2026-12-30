// The shared command layer (C03): the browser editor and `home-studio edit` both change the house
// file through applyCommands. Each operation is parsed, applied to the document and checked; a failing
// operation throws CommandError (with its index), and the caller drops the staged text, so a batch is
// all or nothing. Wall, opening and room operations live in src/core/edit-ops.ts.
import { setSegments } from '../core/ops/strip-segments.ts';
import type { Segment } from '../core/strip-segments.ts';
import { relink } from './links-logic.ts';
import { turnSeat } from '../core/ops/audio-turn.ts';
import { lenText } from '../core/display-units.ts';
import { styleIds } from '../geom/opening-styles.ts';
import { didYouMean } from '../core/unrecognized.ts';
import { HouseDocument, normalize, validate, problemText } from '../core/index.ts';
import { lengthInput } from './length-input.ts';
import type { P2 } from '../core/spec.ts';
import * as ops from '../core/edit-ops.ts';
import * as stableIds from '../core/stable-ids.ts';
import * as stairOps from '../core/ops/stair.ts';
import * as stairFreeOps from '../core/ops/stair-free.ts';
import * as roofOps from '../core/ops/roof.ts';
import * as roofWinOps from '../core/ops/roofwin.ts';
import * as solarOps from '../core/ops/solar.ts';
import { ROOF_PLACE_COMMANDS, roofPlaceCommand } from '../core/ops/roof-place.ts';
import { Materials } from '../geom/materials.ts';
import * as balconyOps from '../core/ops/balcony.ts';
import * as chimneyOps from '../core/ops/chimney.ts';
import * as electricalOps from '../core/ops/electrical.ts';
import * as dimensionOps from '../core/ops/dimension.ts';
import { DIMENSION_EDIT_ROW, dimensionEdit } from '../core/ops/dimension-edit.ts';
import * as blockOps from '../core/ops/block.ts';
import * as voidOps from '../core/ops/void.ts';
import * as gardenOps from '../core/ops/garden.ts';
import * as railingOps from '../core/ops/railing.ts';
import * as kitchenOps from '../core/ops/kitchen.ts';
import * as plantingOps from '../core/ops/planting.ts';
import * as wellOps from '../core/ops/stairwell.ts';
import * as underlayOps from '../core/ops/underlay.ts';
import * as itemOps from '../core/ops/item.ts';
import { ITEM_REPLACE_FIELDS, replaceItem } from '../core/ops/item-replace.ts';
import * as groupOps from '../core/ops/group.ts';
import * as selectOps from '../core/ops/select.ts';
import { ENERGY_COMMANDS, setEnergy } from '../core/ops/energy.ts';
import { PEOPLE_COMMANDS, setPeople } from '../core/ops/people.ts';
import * as settings from '../core/ops/settings.ts';
import { OpError } from '../core/edit-ops.ts';
import * as foundationOps from '../core/ops/foundation.ts';
import * as materialOps from '../core/ops/material.ts';
import * as componentOps from '../core/ops/component.ts';   // #222
import * as modelOps from '../core/ops/model.ts';
import * as roomOps from '../core/ops/room.ts';
import * as floorOps from '../core/ops/floor.ts';
import { copyFloor, type FloorCopy } from '../core/ops/floor-copy.ts';
import { setHa } from '../core/ops/ha-none.ts';
import { ENTITY_ID } from '../ha/match.ts';
import { setNote } from '../core/ops/note.ts';
import { ID_COMMANDS, setId } from '../core/ops/id.ts';
import { paint } from '#paint';                                     // #1004: a page fetches it when it is needed
import { PAINT_COMMAND, type PaintCommand } from '../core/ops/paint-row.ts';

/** A set command that only marks or unmarks `ha` (#318): the rest of the thing stays as it is. */
const onlyHa = (c: Record<string, unknown>, target: string[]) => Object.keys(c).every((k) => k === 'op' || k === 'as' || k === 'ha' || target.includes(k));
import * as buildingOps from '../core/ops/building.ts';
import { planFromShed } from '../core/ops/from-shed.ts';
import { itemToFeature, TO_FEATURE_COMMAND } from '../core/ops/item-to-feature.ts';
import { dropDown, DROP_COMMAND } from '../core/ops/drop-down.ts';
import { shiftCommand } from '../core/ops/building-move.ts';
import { importBuilding } from '../core/ops/building-import.ts';
import type { Say } from '../core/templates.ts';
import { refreshBuilding } from '../core/ops/building-refresh.ts';
import * as canopyOps from '../core/ops/canopy.ts';
import * as rampOps from '../core/ops/ramp.ts';
import * as styleOps from '../core/ops/opening-style.ts';
import { setWindowWell } from '../core/ops/window-well.ts';
import * as terrainOps from '../core/ops/terrain.ts';
import * as terrainLoad from '../core/ops/terrain-load.ts';
import type { CommandFiles } from '../io/batch-files.ts';
import * as certaintyOps from '../core/ops/certainty.ts';
import * as mirrorOps from '../core/ops/mirror.ts';
import { CertaintyError, certaintyChange, certaintyGuard, parseUnlock, type Unlock } from '../core/certainty.ts';
import { splitJoints } from '../core/ops/wall-split.ts';
import { takeRunsOff } from '../core/wall-runs.ts';
import * as wallEdit from '../core/ops/wall-edit.ts';
import * as alignOps from '../core/ops/floor-align.ts';
import * as viewOps from '../core/ops/view.ts';
import * as sectionOps from '../core/ops/section.ts';
import * as partOps from '../core/ops/part.ts';
import * as parcelOps from '../core/ops/parcel.ts';
import * as limitOps from '../core/ops/limit.ts';
import * as hiddenOps from '../core/ops/hidden.ts';
import * as sheetOps from '../core/ops/sheet.ts';
import { setElevation } from './elevation.ts';
import { itemPlace, moveItem, turnItem } from './edits.ts';
import { firstTree, nextTree, pathKey, type Tree } from './house-track.ts';

type Len = number | string;
type Pt = [Len, Len];
type Ref = string;
type Base = { as?: string };

export type EditCommand = Base & (
  | { op: 'move'; id: string; at: [number, number] }
  | { op: 'turn'; id: string; deg: number }
  | { op: 'setBase'; id: string; z: Len }
  | { op: 'item.copy'; id: string; at?: Pt; by?: Pt; drop_refs?: boolean; name?: string }
  | { op: 'item.delete'; id: string; drop_refs?: boolean }
  | { op: 'item.drop-down'; id: string }
  | { op: 'item.to-feature'; id: string }
  | { op: 'item.replace'; id: string; type?: string; model?: string; size?: Len[]; material?: string; name?: string; [style: string]: unknown }
  | groupOps.GroupCommand
  | selectOps.SelectCommand
  | { op: 'item.add'; floor?: string; site?: boolean; type?: string; model?: string; at?: Pt; rect?: Len[]; rot?: number; z?: Len; size?: Len[]; material?: string; name?: string; id?: string; entity?: string; [style: string]: unknown }
  | { op: 'item.set'; id: string; at?: Pt; rot?: number | null; z?: Len | null; size?: Len[] | null; material?: string | null; name?: string | null; entity?: string | null; drop_refs?: boolean; [style: string]: unknown }
  | { op: 'house.init'; name: string; language?: 'en' | 'sv'; defaults?: Record<string, unknown> }
  | { op: 'house.set'; name?: string; language?: 'en' | 'sv' | null; defaults?: Record<string, unknown> | null; corner_boards?: unknown }
  | { op: 'inspect.ignore'; key: string; on?: boolean }
  | { op: 'ha.relink'; entity: string; to: string }
  | { op: 'rule.set'; rule: string; level?: string | null; limit?: number | string | null }
  | { op: 'note.set'; id: string; floor?: string; text?: string | null; private?: boolean }
  | { op: 'id.set'; id: string; to: string | null }
  | { op: 'floor.set'; floor: string; [setting: string]: unknown }
  | { op: 'site.set'; [setting: string]: unknown }
  | { op: 'foundation.set'; [setting: string]: unknown }
  | { op: 'grid.set' | 'car.set' | 'twin.set'; [key: string]: unknown }
  | { op: 'energy.set'; [key: string]: unknown }
  | { op: 'people.set'; people: unknown }
  | { op: 'floor.add'; id: string; z?: Len; height?: Len; name?: string; facade?: string | false }
  | floorOps.FloorCommand
  | FloorCopy
  | { op: 'wall.add'; floor: string; from?: Pt; to?: Pt; points?: Pt[]; closed?: boolean; thickness?: Len; outer?: boolean; material?: string; finish?: Record<string, string>; split?: boolean; bulge?: Len; through?: Pt }
  | { op: 'wall.move-end'; wall: Ref; end: 'from' | 'to'; at: Pt; detach?: boolean; keep_rooms?: boolean }
  | { op: 'wall.move'; wall: Ref; by: Pt; detach?: boolean; keep_rooms?: boolean }
  | { op: 'wall.set'; wall: Ref; [field: string]: unknown }
  | { op: 'wall.delete'; wall: Ref; drop_refs?: boolean }
  | { op: 'wall.split'; wall: Ref; at?: Len; point?: Pt; preview?: boolean }
  | { op: 'wall.offset' | 'wall.extend' | 'wall.trim'; wall: Ref; [field: string]: unknown }
  | { op: 'wall.split-joints'; wall?: Ref; floor?: string }
  | alignOps.FloorAlignCommand
  | { op: 'wall.paint'; wall: Ref; side: string; material: string; at?: Len }
  | PaintCommand
  | { op: 'opening.add'; wall: Ref; kind: 'door' | 'window' | 'open'; width?: Len; centre?: Len; from_start?: Len; from_end?: Len; sill?: Len; head?: Len; frame?: boolean; door?: Record<string, unknown>; shape?: 'rect' | 'round' | 'hex' | 'arch' | 'polygon'; rise?: Len; points?: unknown[]; style?: string }
  | { op: 'opening.move'; opening: Ref; centre?: Len; from_start?: Len; from_end?: Len; by?: Len }
  | { op: 'opening.set'; opening: Ref; [field: string]: unknown }
  | { op: 'opening.delete'; opening: Ref; drop_refs?: boolean }
  | { op: 'room.add'; floor: string; key?: string; name?: string; rect?: Len[]; rects?: Len[][]; points?: Pt[]; from_click?: Pt; material?: string | null; ceiling?: string; area?: string; temperature?: string; humidity?: string; co2?: string; pm25?: string; voc?: string }
  | { op: 'room.reshape'; room: string; floor?: string; rect?: Len[]; rects?: Len[][]; points?: Pt[]; from_click?: Pt }
  | { op: 'room.move-side'; room: string; floor?: string; side?: string | number; by?: Len; sides?: { side: string | number; by: Len }[]; keep_walls?: boolean }
  | { op: 'room.rename'; room: string; floor?: string; name: string }
  | { op: 'room.set'; room: string; floor?: string; name?: string; material?: string | null; ceiling?: string | null; area?: string | null; temperature?: string | null; humidity?: string | null; co2?: string | null; pm25?: string | null; voc?: string | null; ha?: 'none' | null; counts_as?: 'living' | 'secondary' | 'none' | null }
  | { op: 'room.delete'; room: string; floor?: string; drop_refs?: boolean }
  | { op: 'lamp.add'; segments?: (string | Segment)[]; floor: string; kind?: string; at?: Pt; points?: Pt[]; entity?: string; z?: Len; out?: string; name?: string; watts?: number; color?: number[]; sag?: number; mesh?: false; light?: string; entity_down?: string; aim?: number[]; h?: number; lumens?: number; lm_m?: number; kelvin?: number; beam?: number; profile?: string | [number, number][]; dir?: string }
  | { op: 'lamp.set'; segments?: (string | Segment)[] | null; id: string; kind?: string; at?: Pt; points?: Pt[]; entity?: string | null; z?: Len | null; out?: string | null; name?: string | null; watts?: number | null; drop_refs?: boolean; ha?: 'none' | null; color?: number[] | null; sag?: number | null; mesh?: false | null; light?: string | null; entity_down?: string | null; aim?: number[] | null; h?: number | null; lumens?: number | null; lm_m?: number | null; kelvin?: number | null; beam?: number | null; profile?: string | [number, number][] | null; dir?: string | null }
  | { op: 'lamp.delete'; id: string; drop_refs?: boolean }
  | { op: 'device.add'; floor: string; kind: string; type?: string; model?: string; at: Pt; rot?: number; entity?: string; name?: string; size?: Len[]; z?: Len; [extra: string]: unknown }
  | { op: 'device.set'; id: string; kind?: string; type?: string; model?: string | null; at?: Pt; rot?: number | null; entity?: string | null; name?: string | null; size?: Len[] | null; z?: Len | null; drop_refs?: boolean; [extra: string]: unknown }
  | { op: 'device.delete'; id: string; drop_refs?: boolean }
  | { op: 'sensor.add'; floor: string; kind: 'motion' | 'leak' | 'power'; at?: Pt; room?: string; entity?: string; z?: Len; fov?: number; range?: Len; facing?: number; targets?: unknown; zones?: unknown }
  | { op: 'sensor.set'; sensor: Ref; kind?: string | null; at?: Pt; room?: string; entity?: string | null; z?: Len | null; fov?: number | null; range?: Len | null; facing?: number | null; targets?: unknown; zones?: unknown; drop_refs?: boolean; ha?: 'none' | null }
  | { op: 'sensor.delete'; sensor: Ref; drop_refs?: boolean }
  | { op: 'stair.add' | 'stair.set' | 'stair.delete'; floor?: string; stair?: string; [field: string]: unknown }
  | { op: 'stair.free'; from?: string; [field: string]: unknown }
  | { op: 'stairwell.set'; stair?: string; [field: string]: unknown }
  | underlayOps.UnderlayCommand
  | viewOps.ViewCommand
  | sectionOps.SectionCommand
  | partOps.PartCommand
  | parcelOps.ParcelCommand
  | limitOps.LimitCommand
  | { op: 'hidden.add' | 'hidden.set' | 'hidden.delete'; [field: string]: unknown }
  | sheetOps.SheetCommand
  | { op: 'feature.add' | 'feature.set' | 'feature.push' | 'feature.rotate' | 'feature.delete' | 'gate.add' | 'gate.set' | 'gate.delete' | 'ground.add'; feature?: string; gate?: string; [field: string]: unknown }
  | { op: 'railing.add' | 'railing.set' | 'railing.delete' | 'railing.split' | 'railing.cut' | 'railing.join' | 'railing.point' | 'railing.free'; railing?: string; [field: string]: unknown }
  | { op: 'kitchen.add' | 'kitchen.set' | 'kitchen.move' | 'kitchen.remove' | 'kitchen.corner' | 'kitchen.style' | 'kitchen.layout'; [field: string]: unknown }   // #939
  | { op: 'roof.add' | 'roof.set'; roof?: string; [field: string]: unknown }
  | { op: 'roof.delete'; roof: string }
  | { op: 'roof.move' | 'roof.turn' | 'roof.copy'; roof: string; [field: string]: unknown }
  | { op: 'roof.level'; id?: string }
  | { op: 'dormer.add'; roof: string; [field: string]: unknown }
  | { op: 'dormer.set'; dormer: string; [field: string]: unknown }
  | { op: 'dormer.delete'; dormer: string }
  | { op: 'roof_window.add' | 'roof_window.set' | 'roof_window.remove' | 'roofwin.add' | 'roofwin.set' | 'roofwin.delete'; roof?: string; window?: string; [field: string]: unknown }
  | { op: 'solar.add' | 'solar.set' | 'solar.remove'; roof?: string; solar?: string; [field: string]: unknown }   // #878
  | { op: 'balcony.add' | 'balcony.set' | 'balcony.delete'; floor?: string; balcony?: string; [field: string]: unknown }
  | { op: 'electrical.add' | 'electrical.set' | 'electrical.delete' | 'circuit.add' | 'circuit.set' | 'circuit.delete' | 'circuit.assign' | 'circuit.link' | 'circuit.unlink'; [field: string]: unknown }
  | { op: 'block.add' | 'block.set' | 'block.delete' | 'block.push' | 'block.cut.add' | 'block.cut.set' | 'block.cut.delete'; floor?: string; block?: string; [field: string]: unknown }
  | { op: typeof chimneyOps.CHIMNEY_OPS[number]; floor?: string; chimney?: string; [field: string]: unknown }
  | { op: 'void.add' | 'void.set' | 'void.delete'; floor?: string; void?: string; [field: string]: unknown }
  | { op: 'dimension.add' | 'dimension.set' | 'dimension.remove' | 'dimension.edit'; [field: string]: unknown }
  | { op: 'material.add' | 'material.set'; id: string; [field: string]: unknown }
  | { op: 'material.delete'; id: string; replace_with?: string }
  | { op: 'material.replace'; from: unknown; to: string; scope?: unknown; surfaces?: unknown; preview?: boolean }
  | { op: 'material.favourite'; id: string; on?: boolean }
  | modelOps.ModelCommand
  | { op: 'building.add' | 'building.set' | 'building.delete' | 'building.settle' | 'building.pad' | 'building.move' | 'building.copy' | 'building.turn' | 'building.place' | 'building.from-shed'; building?: string | null; [field: string]: unknown }
  | { op: 'canopy.add' | 'canopy.set'; roof?: string; [field: string]: unknown }
  | { op: 'ramp.add' | 'ramp.set' | 'ramp.delete'; ramp?: string; [field: string]: unknown }
  | { op: 'planting.add' | 'planting.set' | 'planting.erase' | 'planting.override' | 'planting.delete'; [field: string]: unknown }
  | { op: 'terrain.set' | 'terrain.point.add' | 'terrain.point.set' | 'terrain.point.delete' | 'terrain.line.add' | 'terrain.line.set' | 'terrain.line.delete' | 'terrain.sculpt' | 'terrain.set-height' | 'terrain.import' | 'terrain.level'; [field: string]: unknown }
);

export class CommandError extends Error {
  constructor(readonly index: number, readonly target: string, message: string, readonly field?: string, readonly detail?: string) {
    super(message);
  }
}

/** Every command, its fields and a working example (edit --help prints them). */
export const COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'move', fields: ['id', 'at'], summary: 'move an item (furniture, device, lamp, garden thing) or a sensor ("main.leaks[0]") to XY metres', example: '{"op":"move","id":"cabinet","at":[3,2]}' },
  { op: 'turn', fields: ['id', 'deg'], summary: 'turn an item by degrees (counter-clockwise)', example: '{"op":"turn","id":"cabinet","deg":90}' },
  { op: 'setBase', fields: ['id','z'], summary: 'set furniture base relative to its floor or garden grade', example: '{"op":"setBase","id":"cabinet","z":"12 cm"}' },
  { op: 'item.copy', fields: ['id', 'at', 'by', 'drop_refs', 'name'], summary: 'copy an item to `at` or `by` from it (`name` names the copy); an HA entity or sensor is refused unless drop_refs (then the copy has none, at any depth). Alias names the copy', example: '{"op":"item.copy","id":"cabinet","by":[1,0],"as":"c2"}' },
  { op: 'item.delete', fields: ['id', 'drop_refs'], summary: 'delete an item (drop_refs to lose its HA entity or sensor)', example: '{"op":"item.delete","id":"cabinet"}' },
  DROP_COMMAND,
  TO_FEATURE_COMMAND,
  { op: 'item.add', fields: ['floor', 'site', ...itemOps.ITEM_ADD_FIELDS], summary: 'add furniture on a floor, or a garden thing with site:true: a catalogue type (sofa, bed, tree ...) and/or a model (lib:<id>, house:<id>, a kit name or a .glb; lib: and house: give their size when none is given); at [x, y] or rect; rot, z (base), size [w, d, h], material (id or #rrggbb), name, id, entity (HA binding), and the style keys of the format (frame, fabric, r, shape ...). Without an id the uid is floor:type:name. Alias names it', example: '{"op":"item.add","floor":"ground","type":"sofa","at":[3,2],"rot":90,"size":[2.2,0.95,0.8],"material":"#6b7a8f","name":"Sofa","as":"sofa"}' },
  { op: 'item.set', fields: ['id', ...itemOps.ITEM_SET_FIELDS, 'drop_refs', 'ha'], summary: 'ha "none": no Home Assistant entity (null removes); change furniture or a garden thing: model (its size comes with it; null removes), at, rot, z, size, material, name, entity and the style keys; null removes a key (removing its entity needs drop_refs). A rename changes a derived uid', example: '{"op":"item.set","id":"ground:sofa:sofa","size":[2.4,1,0.8],"material":"#336699"}' },
  { op: 'item.replace', fields: ['id', ...ITEM_REPLACE_FIELDS], summary: 'put another piece where a piece of furniture or a garden thing stands: a type and/or a model (lib:<id>, house:<id>, a kit name or a .glb), with its own size, colours and options. The place, turn, height above the floor, name (unless name gives a new one), id, Home Assistant entity and notes stay; the old piece\'s size, colours, options and component go. A confirmed size needs unlock', example: '{"op":"item.replace","id":"ground:sofa:sofa","type":"armchair"}' },
  { op: 'house.init', fields: ['name', 'language', 'defaults'], summary: 'start an empty file, optionally with its language (en|sv) and defaults', example: '{"op":"house.init","name":"Cabin","language":"sv","defaults":{"height":2.4}}' },
  { op: 'house.set', fields: ['name', 'language', 'defaults', 'corner_boards'], summary: 'rename the house, set its language (renames element ids), defaults (merged; null removes a key) or corner_boards: the boards on the corners of every facade of boards, {material, width}, true (white, 12 cm) or false', example: '{"op":"house.set","defaults":{"cut":"1.1 m","furniture":"simple"}}' },
  { op: 'note.set', fields: ['id', 'floor', 'text', 'private'], summary: 'the note written on a thing, room (by key, with floor if two have it), floor, wall or opening (by id); null text removes it; private leaves it out of the house handbook unless private details are asked for', example: '{"op":"note.set","id":"cabinet","text":"Spare key inside","private":true}' },
  { op: 'inspect.ignore', fields: ['key', 'on'], summary: 'leave a finding of the tour out from now on, by its key, ref, place or detector; on false brings it back', example: '{"op":"inspect.ignore","key":"placement:sofa:outside"}' },
  { op: 'ha.relink', fields: ['entity', 'to'], summary: 'the entity has another id in Home Assistant now: change it everywhere the house file names it (lamps, devices, doors, windows, sensors, climate); an installation history keeps its earlier entries', example: '{"op":"ha.relink","entity":"binary_sensor.window_2","to":"binary_sensor.kitchen_window"}' },
  { op: 'rule.set', fields: ['rule', 'level', 'limit'], summary: 'change a design rule of this house (home-studio rules --list): level error|warning|off, limit the number it goes by (a length, or a share from 0 to 1); null puts back the usual', example: '{"op":"rule.set","rule":"walkway","level":"error","limit":"70 cm"}' },
  { op: 'floor.set', fields: ['floor', ...Object.keys(settings.FLOOR_FIELDS)], summary: 'set a floor\'s name, z, height, facade (material, #rrggbb or false), facade_from (plinth start), corner_boards ({material, width}, true or false: over the house\'s, whatever its facade is), cut, ceiling (knee height or {knee, slope, across, from, to, flat}), buildup (layers [{name, thickness, material}] top-down), buildup_zones ([{name, rect or points, buildup}]) and wall/door/window defaults; null removes a key', example: '{"op":"floor.set","floor":"ground","facade":"brick","facade_from":"1.8 m","ceiling":{"knee":0.85}}' },
  { op: 'grid.set', fields: [...settings.GRID_KEYS], summary: 'the main fuse box for the power-flow overlay: sensor (entity), at [x,y,z], floor, street, entry; null removes a key', example: '{"op":"grid.set","sensor":"sensor.grid_power","at":[2,1,1.4],"floor":"basement"}' },
  ...ENERGY_COMMANDS,
  ...PEOPLE_COMMANDS,
  { op: 'car.set', fields: ['name', 'charger_mode', 'presence', 'windows', 'doors', 'label', 'cable', 'floor'], summary: 'extra data of the car device: name, charger_mode, presence, windows, doors, label [x,y,z], cable [[x,y,z],...], floor; null removes a key', example: '{"op":"car.set","name":"Car","presence":"device_tracker.car","cable":[[1,2,1],[3,2,0.5]]}' },
  { op: 'twin.set', fields: ['path', 'value'], summary: 'other data passed to the viewer as it is: path (dotted, e.g. mower.zones) and value (null removes it)', example: '{"op":"twin.set","path":"mower.zones","value":[1,2]}' },
  { op: 'site.set', fields: [...settings.SITE_FIELDS], summary: 'set the site\'s grade, plot [x0,y0,x1,y1], ground (material or false), geo {lat, lon, north_deg, anchor} (where the house is on the earth: lat/lon in WGS84 degrees of the model point anchor [x, y], default 0,0; north_deg the compass bearing of +y; keys given merge into what is there; null removes the position), datum (the height above the sea of the house\'s zero, z = 0, in metres; survey points that have heights win over it), within {outline, floors, on_floor, floor_height, ground_height, plinth, roof, windows, color, name, guessed} (the building an apartment is in, drawn round it as context: the ground then follows from on_floor and grade goes away; keys given merge), climate {zone, zone_source, soil, exposure} (the growing conditions: zone is the Swedish growing zone 1-8, which the owner reads at zonkartan.se: never work it out from the position; soil sand|loam|clay|peat|unknown, exposure sheltered|normal|windy; keys given merge, null removes one), center, outdoor_center, lift, latitude, longitude (old names: they update geo when it exists); null removes a key (roofs and features have their own commands)', example: '{"op":"site.set","grade":-0.8,"ground":false,"plot":[-5,-5,20,15]}' },
  { op: 'foundation.set', fields: ['building', ...foundationOps.FOUNDATION_FIELDS], summary: 'how the house (building: a detached building instead) meets the ground: type slab|stepped|walkout|piers|raised, level, axis, steps [{at, level}], spacing, crawl, sill, slab (thickness, default 15 cm), wall (perimeter wall thickness); null removes a key', example: '{"op":"foundation.set","type":"raised","slab":"20 cm"}' },
  { op: 'floor.add', fields: ['id', 'z', 'height', 'name', 'facade'], summary: 'add a floor (z defaults to on top of the last one; facade defaults to that of the floor under it)', example: '{"op":"floor.add","id":"ground","height":2.6}' },
  { op: 'floor.insert', fields: ['above', 'below', 'id', 'name', 'height', 'shift', 'facade', 'gap'], summary: 'insert a floor above or below one; the floors over it move up (under the lowest: a basement, the rest stay unless shift). Its facade is that of the floor under it, else over it, unless given; gap is the slab between it and its neighbour (default 0)', example: '{"op":"floor.insert","below":"ground","id":"basement","height":2.3}' },
  { op: 'floor.copy', fields: ['from', 'above', 'below', 'id', 'name', 'height', 'gap', 'what', 'openings'], summary: 'a new floor above or below one (default above `from`) with the walls of `from`: what is outer (its outer walls and one room, the default), walls (all walls and rooms) or all (furniture, lamps and devices too). openings on the outer walls: none (default), windows (default for all) or all. New ids, no Home Assistant entities, no certainty marks (`dropped`); stairs, voids and balconies are not copied. On top of a building its roof and sloping ceiling move up', example: '{"op":"floor.copy","from":"upper","id":"attic","what":"outer"}' },
  { op: 'floor.delete', fields: ['floor', 'force'], summary: 'delete a floor (the floors over it come down); refused, with a list, while stairs, sheets, views, roofs, refs or HA bindings name it, unless force (drops or repairs them)', example: '{"op":"floor.delete","floor":"attic"}' },
  { op: 'floor.move', fields: ['floor', 'to', 'above', 'below'], summary: 'reorder a floor: to a position (0 the lowest), up or down, or above/below a floor; levels restack', example: '{"op":"floor.move","floor":"upper","to":"down"}' },
  { op: 'wall.add', fields: ['floor', 'from', 'to', 'points', 'closed', 'thickness', 'outer', 'material', 'finish', 'split'], summary: 'draw one wall (from, to) or a chain (points, closed); reports the walls it joins. split: true also splits walls where a new one meets or crosses them (split; a joint inside a door or window, or a confirmed length, is left whole: skipped). Alias @a is the first, @a.N the Nth (0-based)', example: '{"op":"wall.add","floor":"ground","points":[[0,0],[6,0],[6,4],[0,4]],"closed":true,"outer":true,"thickness":"30 cm","as":"shell"}' },
  { op: 'wall.move-end', fields: ['wall', 'end', 'at', 'detach', 'keep_rooms'], summary: 'drag one end; joined ends and the rooms along the walls follow (detach: neither; keep_rooms: rooms stay)', example: '{"op":"wall.move-end","wall":"ground.walls[0]","end":"to","at":[6.5,0]}' },
  { op: 'wall.move', fields: ['wall', 'by', 'detach', 'keep_rooms'], summary: 'translate a wall; joined walls and T-stems stretch, its openings go along, the rooms along it follow (detach: none of the others; keep_rooms: rooms stay)', example: '{"op":"wall.move","wall":"ground.walls[1]","by":[0.5,0]}' },
  { op: 'wall.set', fields: ['wall', ...ops.WALL_FIELDS], summary: 'set thickness, outer, material, facade, plinth, corner_boards ({material, width}, true or false: over its floor\'s), top, height (an inner wall lower than the ceiling, metres above the floor; null: up to the ceiling), out, extend, finish {side: material, a list of bands [{material, z: [from, to], offset, width}] (a plain material in it: the face under them) or null}, bulge (a curved wall: metres its middle stands off the straight line between its ends, + to the left) or through (a point it passes); null removes', example: '{"op":"wall.set","wall":"ground.walls[0]","thickness":0.3,"finish":{"n":"wall_tiles"}}' },
  { op: 'wall.paint', fields: ['wall', 'side', 'material', 'at'], summary: 'paint a wall face; with `at` (metres from the wall\'s `from`) only the segment holding it, bounded by wall junctions and opening edges, as a full-height finish band; repainting replaces it, equal neighbours merge', example: '{"op":"wall.paint","wall":"ground.walls[3]","side":"s","material":"#c8d6e5","at":6}' },
  PAINT_COMMAND,
  { op: 'wall.split', fields: ['wall', 'at', 'point', 'preview'], summary: 'split a wall at `at` (metres from its from) or the `point` [x, y] nearest on it: it keeps its id and the openings before the cut; a new wall (appended, with its own id) takes the rest. Every opening keeps its id. Alias @a names the new wall', example: '{"op":"wall.split","wall":"ground.walls[0]","at":2.5}' },
  { op: 'wall.split-joints', fields: ['wall', 'floor'], summary: 'split a `wall`, or every wall of a `floor`, where other walls end on it or cross it: each piece is a wall of its own, keeping openings, finishes and ids. Reports split, and skipped with why (a joint inside a door or window, a confirmed length without unlock)', example: '{"op":"wall.split-joints","wall":"ground.walls[0]"}' },
  { op: 'wall.delete', fields: ['wall', 'drop_refs'], summary: 'delete a wall and its openings (drop_refs to lose a door sensor)', example: '{"op":"wall.delete","wall":"ground.walls[3]"}' },
  { op: 'opening.add', fields: ['wall', 'kind', 'width', 'centre', 'from_start', 'from_end', 'sill', 'head', 'frame', 'door', 'shape', 'rise', 'points', 'style', 'covering', 'window_well'], summary: 'window_well: true, or {depth, sides, below, rise, thickness, material, grating}, a well dug out outside a window or door under the ground; add a door, window or open passage; exactly one of centre, from_start (near edge, metres from the wall\'s `from`), from_end (from its `to`); a window or hole may have shape round|hex|arch (rise: the arch\'s height) or polygon (points: [[along, height], ...] from its offset and above the floor, at least three, inside its width and height; no width, sill or head); style: a door or window style from the library or the house\'s opening_styles', example: '{"op":"opening.add","wall":"ground.walls[0]","kind":"window","width":1.2,"centre":3,"sill":0.9,"head":2.1,"as":"win"}' },
  { op: 'opening.move', fields: ['opening', 'centre', 'from_start', 'from_end', 'by'], summary: 'slide an opening along its wall', example: '{"op":"opening.move","opening":"ground.walls[0].openings[0]","from_end":1}' },
  { op: 'opening.set', fields: ['opening', 'kind', 'width', 'anchor', 'sill', 'head', 'frame', 'door', 'flip', 'drop_refs', 'shape', 'rise', 'points', 'style', 'ha', 'covering', 'window_well', 'entity'], summary: 'window_well: as in opening.add, changing the keys given (null removes it); entity: a window\'s contact (null removes, with drop_refs; a door\'s is door.entity); ha "none": it has no Home Assistant entity (null removes); change kind, width (anchor start|centre|end), sill, head, shape (rect|round|hex|arch|polygon, null: rect), rise (an arch\'s), points (a polygon\'s [[along, height], ...]), door {name, entity, lock (lock.x), hinge, opens, swing ...}; flip "hinge", "swing" or both; style: a door\'s ' + styleIds('door').join('|') + ' or a window\'s ' + styleIds('window').join('|') + ' (null removes); covering: a window\'s {type venetian|roller|curtain|shutter|pleated, side in|out, material, entity cover.x}, keys given are changed, null removes', example: '{"op":"opening.set","opening":"ground.walls[2].openings[0]","flip":["hinge","swing"]}' },
  { op: 'opening.delete', fields: ['opening', 'drop_refs'], summary: 'delete an opening', example: '{"op":"opening.delete","opening":"ground.walls[0].openings[0]"}' },
  { op: 'room.add', fields: ['floor', 'key', 'name', 'rect', 'rects', 'points', 'from_click', 'material', 'ceiling', 'area', 'temperature', 'humidity', 'co2', 'pm25', 'voc'], summary: 'add a room from rect(s), points, or from_click [x, y] inside walls (fails with the leak position)', example: '{"op":"room.add","floor":"ground","name":"Living room","from_click":[3,2]}' },
  { op: 'room.move-side', fields: ['room', 'floor', 'side', 'by', 'sides', 'keep_walls'], summary: 'move a side of a room by metres (positive outward): the walls along it, and those carrying on its straight line, move and every room follows. side is n, e, s, w or an edge index (edge i runs from corner i to i+1; a rect is (x0,y0),(x1,y0),(x1,y1),(x0,y1)); sides [{side, by}, ...] drags a corner; keep_walls reshapes this room only', example: '{"op":"room.move-side","room":"kitchen","side":"e","by":0.5}' },
  { op: 'room.reshape', fields: ['room', 'floor', 'rect', 'rects', 'points', 'from_click'], summary: 'new outline; keeps rects or points as the room had them', example: '{"op":"room.reshape","room":"living_room","rect":[0,0,5,4]}' },
  { op: 'room.rename', fields: ['room', 'floor', 'name'], summary: 'change the display name (key and HA area stay)', example: '{"op":"room.rename","room":"living_room","name":"Lounge"}' },
  { op: 'room.set', fields: ['room', 'floor', ...roomOps.ROOM_SET_FIELDS], summary: 'ha "none": no Home Assistant area (null removes); change a room\'s name, floor material, ceiling material, HA area, its sensors (temperature, humidity, co2, pm25, voc: entity ids), and buildup (its floor layers [{name, thickness, material}] top-down, over the floor\'s); counts_as living, secondary or none in the area totals (null removes all but name)', example: '{"op":"room.set","room":"living_room","material":"oak","area":"living_room"}' },
  { op: 'room.delete', fields: ['room', 'floor', 'drop_refs'], summary: 'delete a room (drop_refs to lose its area, sensors and motion entries)', example: '{"op":"room.delete","room":"living_room"}' },
  { op: 'lamp.add', fields: ['floor', 'kind', 'at', 'points', 'entity', 'z', 'out', 'name', 'watts', ...ops.LAMP_EXTRA_KEYS, 'segments'], summary: `add a lamp: kind ${ops.LAMP_KINDS.join('|')}; at [x, y], or points for ${ops.POINT_LAMPS.join(', ')}; out (n|s|e|w) for ${ops.FACING_LAMPS.join(', ')}; entity a light (may come later); segments (strip): the lights of its parts, [light.a, light.b] or [{entity, from, to}] (0 to 1); color [r,g,b] 0-1; sag (string); entity_down: the lower light of a ${ops.TWO_LIGHT_LAMPS.join('/')} fitting (entity is the upper); mesh false: only the light (no kind; points [x,y,z], light POINT|SPOT, aim); spot: a garden spike spotlight (h, aim); strip: an LED strip along points. Light output: lumens (each fitting), kelvin, beam (degrees) or profile; a strip lm_m, dir up|down|out (dir out faces the side in out). Alias names it`, example: '{"op":"lamp.add","floor":"ground","kind":"ceiling","at":[3,2],"entity":"light.living_room","as":"lamp"}' },
  { op: 'lamp.set', fields: ['id', 'kind', 'at', 'points', 'entity', 'z', 'out', 'name', 'watts', 'drop_refs', 'ha', ...ops.LAMP_EXTRA_KEYS, 'segments'], summary: 'ha "none": no Home Assistant entity (null removes); change a lamp (the keys of lamp.add; null removes a key; removing its entity needs drop_refs). Changing kind between at and points kinds converts them', example: '{"op":"lamp.set","id":"ground:lamp:living_room","kind":"pendant","z":1.6}' },
  { op: 'lamp.delete', fields: ['id', 'drop_refs'], summary: 'delete a lamp (drop_refs to lose its light)', example: '{"op":"lamp.delete","id":"ground:lamp:living_room","drop_refs":true}' },
  { op: 'device.add', fields: ['floor', 'kind', 'type', 'model', 'at', 'rot', 'entity', 'name', 'size', 'z', ...ops.DEVICE_EXTRA_KEYS], summary: `add a device (model lib:<id> or a .glb draws it with that model instead): kind ${ops.DEVICE_KINDS.join('|')}; type the furniture it is drawn as (default from the kind: ${Object.entries(ops.DEVICE_TYPE).map(([k, t]) => k + ' ' + t).join(', ')}, else box); the viewer's keys of its kind (alert, remaining, status, steam, presence, lock, tap, boost, supply, hot_water, label, lift, slide ...) and its paint (material, frame ...). A camera takes fov (degrees), range (m) and facing (degrees ccw from east)`, example: '{"op":"device.add","floor":"ground","kind":"screen","at":[3,0.2],"entity":"media_player.tv","as":"tv"}' },
  { op: 'device.set', fields: ['id', 'kind', 'type', 'model', 'at', 'rot', 'entity', 'name', 'size', 'z', 'drop_refs', 'ha', ...ops.DEVICE_EXTRA_KEYS], summary: 'ha "none": no Home Assistant entity (null removes); change a device (model lib:<id> or a .glb; the keys of device.add; null removes a key; removing its entity needs drop_refs)', example: '{"op":"device.set","id":"ground:tv:tv","entity":"media_player.living_room"}' },
  { op: 'device.delete', fields: ['id', 'drop_refs'], summary: 'delete a device (drop_refs to lose its entity)', example: '{"op":"device.delete","id":"ground:tv:tv","drop_refs":true}' },
  { op: 'sensor.add', fields: ['floor', 'kind', 'at', 'room', 'entity', 'z', 'fov', 'range', 'facing', 'targets', 'zones'], summary: 'add a motion sensor (in the room under `at`, or `room`), a leak sensor or a power sensor; entity may come later. A motion sensor takes fov (degrees), range (m) and facing (degrees ccw from east) for coverage. Alias @a names it', example: '{"op":"sensor.add","floor":"ground","kind":"motion","at":[2,1],"entity":"binary_sensor.hall_motion"}' },
  { op: 'sensor.set', fields: ['sensor', 'kind', 'at', 'room', 'entity', 'z', 'fov', 'range', 'facing', 'targets', 'zones', 'drop_refs', 'ha'], summary: 'ha "none": no Home Assistant entity (null removes); move or rebind a sensor; a motion sensor moved into another room takes that room. A motion sensor takes kind pir|mmwave|presence, fov (degrees), range (m) and facing (degrees ccw from east), and for a radar targets [{x: sensor, y: sensor}] and zones [{rect: [x1, y1, x2, y2] in metres from the sensor, entity}], whole lists of at most 10 that need at and facing; null removes one', example: '{"op":"sensor.set","sensor":"ground.leaks[0]","at":[9.3,6.4]}' },
  { op: 'sensor.delete', fields: ['sensor', 'drop_refs'], summary: 'delete a sensor (drop_refs to lose its entity)', example: '{"op":"sensor.delete","sensor":"ground.motion[0]","drop_refs":true}' },
  ...wallEdit.WALL_EDIT_COMMANDS,
  ...alignOps.FLOOR_ALIGN_COMMANDS,   // #774
  ...stairOps.STAIR_COMMANDS,
  ...stairFreeOps.STAIR_FREE_COMMANDS,   // #793
  ...wellOps.STAIRWELL_COMMANDS,
  ...underlayOps.UNDERLAY_COMMANDS,
  ...viewOps.VIEW_COMMANDS,
  ...sectionOps.SECTION_COMMANDS,
  ...partOps.PART_ROWS.map((r) => ({ ...r, fields: [...r.fields] })),
  ...parcelOps.PARCEL_COMMANDS,   // #384
  ...limitOps.LIMIT_COMMANDS,     // #687
  ...hiddenOps.HIDDEN_COMMANDS,
  ...sheetOps.SHEET_COMMANDS,
  ...roofOps.ROOF_COMMANDS,
  ...ROOF_PLACE_COMMANDS,
  ...roofWinOps.ROOFWIN_COMMANDS,
  ...solarOps.SOLAR_COMMANDS,   // #878
  ...balconyOps.BALCONY_COMMANDS,
  ...electricalOps.ELECTRICAL_COMMANDS,
  ...dimensionOps.DIMENSION_COMMANDS,
  DIMENSION_EDIT_ROW,   // #208
  ...blockOps.BLOCK_COMMANDS,
  ...chimneyOps.CHIMNEY_COMMANDS,
  ...voidOps.VOID_COMMANDS,   // #475
  ...gardenOps.GARDEN_COMMANDS,
  ...railingOps.RAILING_COMMANDS,   // #762
  ...kitchenOps.KITCHEN_COMMANDS,   // #939
  ...plantingOps.PLANTING_COMMANDS,
  ...materialOps.MATERIAL_COMMANDS,
  ...componentOps.COMPONENT_COMMANDS,   // #222
  ...modelOps.MODEL_COMMANDS,
  ...buildingOps.BUILDING_COMMANDS,
  ...canopyOps.CANOPY_COMMANDS,
  ...rampOps.RAMP_COMMANDS,
  ...terrainOps.TERRAIN_COMMANDS,
  ...groupOps.GROUP_COMMANDS,
  ...selectOps.SELECT_COMMANDS,
  ...mirrorOps.MIRROR_COMMANDS,
  ...certaintyOps.CERTAINTY_COMMANDS,
  ...ID_COMMANDS,   // #815
];

export function commandHelp(): string {
  return COMMANDS.map((c) => `  ${c.op}: ${c.summary}\n    ${c.example}`).join('\n');
}

COMMANDS.find((x) => x.op === 'wall.add')!.fields.push('extend', 'top', 'height', 'facade', 'out', 'bulge', 'through');
COMMANDS.find((x) => x.op === 'wall.add')!.fields.push('id');
for (const op of ['sensor.add', 'sensor.set']) { const d = COMMANDS.find((x) => x.op === op)!; d.fields.push('label'); d.summary += '; label (a power sensor\'s short text beside it in the plan and the viewer; null removes)'; }
COMMANDS.find((x) => x.op === 'wall.add')!.summary += '; id names a single wall (stable; any op takes it as the wall, wall.set id changes it); extend, top, height, facade, out as wall.set (finish sides that do not suit a segment are skipped for it); bulge or through curves a single wall, as in wall.set';
COMMANDS.find((x) => x.op === 'opening.add')!.fields.push('at');
COMMANDS.find((x) => x.op === 'opening.add')!.summary += '; or at [x, y] (projected onto the wall); door hinge start|end or a compass side n|s|e|w (the wall end that lies that way)';

const SHAPES = ['rect', 'rects', 'points', 'from_click'];

type Target =
  | { kind: 'item'; id: string }
  | { kind: 'wall'; fi: number; wi: number }
  | { kind: 'opening'; fi: number; wi: number; j: number }
  | { kind: 'room'; fi: number; key: string }
  | { kind: 'sensor'; fi: number; list: 'motion' | 'leaks' | 'power'; k: number }
  | stairOps.StairTarget
  | roofOps.RoofTarget
  | roofWinOps.RoofWinTarget
  | solarOps.SolarTarget
  | balconyOps.BalconyTarget
  | blockOps.BlockTarget
  | chimneyOps.ChimneyTarget
  | voidOps.VoidTarget
  | gardenOps.GardenTarget
  | buildingOps.BuildingTarget
  | terrainOps.TerrainTarget
  | rampOps.RampTarget;

class ItemError extends Error { constructor(readonly target: string, message: string, readonly field?: string) { super(message); } }

class Run {
  aliases = new Map<string, Target>();
  changes: Record<string, unknown>[] = [];
  touched = new Map<string, { before: any; after: any }>();
  /** what the batch's unlock ops allow (#362) */
  unlocks: Unlock[] = [];
  /** what a building moved or turned in this batch (#601) */
  frames: Unlock[] = [];
  say?: Say;
  /** the files the batch names, read before it runs (#765) */
  files?: CommandFiles;
  constructor(readonly doc: HouseDocument, readonly explicit: boolean) {}

  fail(message: string, field?: string): never { throw new ops.OpError(message, field); }

  len(v: unknown, field: string, signed = false): number {
    if (typeof v === 'number') { if (!Number.isFinite(v) || (!signed && v < 0)) this.fail(`${field} must be a ${signed ? '' : 'non-negative '}length in metres`, field); return v; }
    if (typeof v === 'string') { const r = lengthInput(v, { signed, defaultUnit: 'm' }); if (!r.ok) this.fail(`${field}: ${r.message}`, field); return r.metres; }
    return this.fail(`${field} must be a length: metres or text like "90 cm"`, field);
  }
  optLen(v: unknown, field: string, signed = false) { return v === undefined ? undefined : this.len(v, field, signed); }
  pt(v: unknown, field: string): P2 {
    if (!Array.isArray(v) || v.length !== 2) this.fail(`${field} must be [x, y] in metres`, field);
    return [this.len(v[0], field, true), this.len(v[1], field, true)];
  }
  str(v: unknown, field: string): string { if (typeof v !== 'string' || !v) this.fail(`${field} must be a non-empty string`, field); return v; }
  bool(v: unknown, field: string): boolean | undefined { if (v !== undefined && typeof v !== 'boolean') this.fail(`${field} is true or false`, field); return v as boolean | undefined; }

  wall(v: unknown, field = 'wall'): ops.WallT {
    const s = this.str(v, field);
    if (s.startsWith('@')) {
      const t = this.aliases.get(s);
      if (!t || t.kind !== 'wall') this.fail(`${s} is not a wall alias from this batch`, field);
      return { fi: t.fi, wi: t.wi };
    }
    const byId = ops.wallById(this.doc.raw(), s);   // a wall's own id is stable: no --expect needed (#128)
    if (byId) return byId;
    if (this.explicit) this.fail('derived ID requires --expect from inspect', field);
    return ops.parseWallRef(this.doc.raw(), s, field);
  }
  opening(v: unknown, field = 'opening'): ops.OpeningT {
    const s = this.str(v, field);
    if (s.startsWith('@')) {
      const t = this.aliases.get(s);
      if (!t || t.kind !== 'opening') this.fail(`${s} is not an opening alias from this batch`, field);
      return { fi: t.fi, wi: t.wi, j: t.j };
    }
    if (/^[A-Za-z][\w-]{0,40}\.openings\[\d+\]$/.test(s)) return ops.parseOpeningRef(this.doc.raw(), s, field);   // by wall id (#128)
    if (stableIds.ID_RE.test(s)) return ops.parseOpeningRef(this.doc.raw(), s, field);   // its own durable id (D5): no --expect needed
    if (this.explicit) this.fail('derived ID requires --expect from inspect', field);
    return ops.parseOpeningRef(this.doc.raw(), s, field);
  }
  room(c: Record<string, unknown>): ops.RoomT {
    const s = this.str(c.room, 'room');
    const raw = this.doc.raw();
    if (s.startsWith('@')) {
      const t = this.aliases.get(s);
      if (!t || t.kind !== 'room') this.fail(`${s} is not a room alias from this batch`, 'room');
      return ops.findRoom(raw, t.key, String(raw.floors[t.fi].id));
    }
    return ops.findRoom(raw, s, c.floor === undefined ? undefined : this.str(c.floor, 'floor'));
  }
  /** What a certainty mark names for an alias of this batch: an item's uid, or a wall's, opening's or room's place. */
  markRef(s: string): string {
    const t = this.aliases.get(s), floor = (fi: number) => String(this.doc.raw().floors[fi].id);
    if (t?.kind === 'item') return t.id;
    if (t?.kind === 'wall') return `${floor(t.fi)}.walls[${t.wi}]`;
    if (t?.kind === 'opening') return `${floor(t.fi)}.walls[${t.wi}].openings[${t.j}]`;
    if (t?.kind === 'room') return `${floor(t.fi)}/${t.key}`;
    return this.fail(`${s} is not an item, wall, opening or room alias from this batch`, 'id');
  }
  bind(c: Record<string, unknown>, t: Target | Target[]) {
    if (c.as === undefined) return;
    const list = Array.isArray(t) ? t : [t];
    const name = '@' + c.as;
    if (this.aliases.has(name)) this.fail('alias already in use', 'as');
    this.aliases.set(name, list[0]);
    if (Array.isArray(t)) list.forEach((x, i) => this.aliases.set(`${name}.${i}`, x));
  }
  /** An intentional edit gives its wall, opening or room a durable id (D5) and reports it on the last change. */
  stamp(kind: 'wall' | 'opening' | 'room', t: { fi: number; wi?: number; j?: number; key?: string }) {
    const raw = this.doc.raw();
    const path: (string | number)[] = kind === 'room'
      ? ['floors', t.fi, 'rooms', (raw.floors[t.fi].rooms ?? []).findIndex((r: any) => String(r?.key) === t.key)]
      : kind === 'wall' ? ['floors', t.fi, 'walls', t.wi!] : ['floors', t.fi, 'walls', t.wi!, 'openings', t.j!];
    if (path[3] === -1) return;
    const id = stableIds.ensureStableId(this.doc, kind, path);   // a short-form wall stays short, without one
    const last = this.changes.at(-1);
    if (id && last && last.stable === undefined) last.stable = id;
  }
  /** Keep aliases on their walls and openings after a delete shifted the indexes. */
  shift(deleted: { fi: number; wi: number; j?: number }) {
    for (const [k, t] of this.aliases) {
      if ((t.kind !== 'wall' && t.kind !== 'opening') || t.fi !== deleted.fi) continue;
      if (deleted.j === undefined) {
        if (t.wi === deleted.wi) this.aliases.delete(k); else if (t.wi > deleted.wi) this.aliases.set(k, { ...t, wi: t.wi - 1 });
      } else if (t.kind === 'opening' && t.wi === deleted.wi) {
        if (t.j === deleted.j) this.aliases.delete(k); else if (t.j > deleted.j) this.aliases.set(k, { ...t, j: t.j - 1 });
      }
    }
  }
  sensor(v: unknown, field = 'sensor'): ops.SensorT {
    const s = this.str(v, field);
    if (s.startsWith('@')) {
      const t = this.aliases.get(s);
      if (!t || t.kind !== 'sensor') this.fail(`${s} is not a sensor alias from this batch`, field);
      return { fi: t.fi, list: t.list, k: t.k };
    }
    return ops.parseSensorRef(this.doc.raw(), s, field);
  }
  /** Keep aliases on their sensors after a delete shifted the indexes. */
  shiftSensor(d: ops.SensorT) {
    for (const [k, t] of this.aliases) {
      if (t.kind !== 'sensor' || t.fi !== d.fi || t.list !== d.list) continue;
      if (t.k === d.k) this.aliases.delete(k); else if (t.k > d.k) this.aliases.set(k, { ...t, k: t.k - 1 });
    }
  }
  optStr(v: unknown, field: string): string | null | undefined { return v === undefined || v === null ? v as null | undefined : this.str(v, field); }
  optNullLen(v: unknown, field: string, signed = false): number | null | undefined { return v === null ? null : this.optLen(v, field, signed); }
  optPt(v: unknown, field: string): P2 | undefined { return v === undefined ? undefined : this.pt(v, field); }
  pts(v: unknown, field: string): P2[] | undefined {
    if (v === undefined) return undefined;
    if (!Array.isArray(v)) this.fail(`${field} is a list of [x, y]`, field);
    return (v as unknown[]).map((p) => this.pt(p, field));
  }
  /** An item alias or uid in the batch, then the device or lamp itself. */
  itemOrAlias(v: unknown): string {
    const s = this.str(v, 'id');
    const t = this.aliases.get(s);
    return t?.kind === 'item' ? t.id : s;
  }

  position(c: Record<string, unknown>, allowBy = false): ops.At | { by: number } {
    const keys = ['centre', 'from_start', 'from_end', ...(allowBy ? ['by'] : [])].filter((k) => c[k] !== undefined);
    if (keys.length !== 1) this.fail(`give exactly one of centre, from_start, from_end${allowBy ? ', by' : ''}`, keys[1] ?? 'centre');
    const k = keys[0], v = this.len(c[k], k, k === 'by');
    return k === 'centre' ? { centre: v } : k === 'from_start' ? { fromStart: v } : k === 'from_end' ? { fromEnd: v } : { by: v };
  }
  shape(c: Record<string, unknown>): ops.Shape {
    const keys = SHAPES.filter((k) => c[k] !== undefined);
    if (keys.length !== 1) this.fail('give exactly one of rect, rects, points, from_click', keys[1] ?? 'rect');
    const k = keys[0];
    if (k === 'from_click') return { click: this.pt(c.from_click, k) };
    if (k === 'points') {
      if (!Array.isArray(c.points)) this.fail('points is a list of [x, y]', k);
      return { points: (c.points as unknown[]).map((p) => this.pt(p, k)) };
    }
    const rects = k === 'rect' ? [c.rect] : c.rects;
    if (!Array.isArray(rects)) this.fail('rects is a list of [x0, y0, x1, y1]', k);
    return {
      rects: (rects as unknown[]).map((r) => {
        if (!Array.isArray(r) || r.length !== 4) this.fail(`${k} is [x0, y0, x1, y1]`, k);
        return r.map((v) => this.len(v, k, true)) as [number, number, number, number];
      }),
    };
  }

  /** Friendly spellings, resolved against the wall before the op runs: opening `at: [x, y]` (projected onto the wall) and a door's
   *  `hinge` as a compass side (the wall end that lies that way). Returns the command unchanged when neither is used. */
  prep(c: Record<string, any>): Record<string, any> {
    if (c.op !== 'opening.add' && c.op !== 'opening.set') return c;
    const wantsAt = c.op === 'opening.add' && c.at !== undefined, compass = c.door && typeof c.door === 'object' && ['n', 's', 'e', 'w'].includes(c.door.hinge);
    if (!wantsAt && !compass) return c;
    const t = c.op === 'opening.add' ? this.wall(c.wall) : this.opening(c.opening);
    const w = this.doc.raw().floors[t.fi].walls[t.wi];
    const [a, b] = Array.isArray(w) ? [[w[0], w[1]], [w[2], w[3]]] : [w.from, w.to];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const out = { ...c };
    if (wantsAt) {
      if (c.centre !== undefined || c.from_start !== undefined || c.from_end !== undefined) this.fail('give at or one of centre, from_start, from_end', 'at');
      const p = this.pt(c.at, 'at'), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const along = (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1], off = Math.abs((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]);
      if (off > 0.5) this.fail(`at [${p}] is ${lenText(off)} from the wall: give a point on or next to it`, 'at');
      delete out.at;
      out.centre = Math.round(along * 1000) / 1000;
    }
    if (compass) {
      const h = c.door.hinge as string, horiz = Math.abs(a[1] - b[1]) < 1e-6, vert = Math.abs(a[0] - b[0]) < 1e-6;
      if (!(h === 'e' || h === 'w' ? horiz : vert)) this.fail(`hinge ${h} needs a wall running ${h === 'e' || h === 'w' ? 'east-west' : 'north-south'}; this one does not (use start or end)`, 'hinge');
      const k = h === 'e' || h === 'w' ? 0 : 1, lowIsFrom = a[k] < b[k], low = h === 'w' || h === 'n';
      out.door = { ...c.door, hinge: low === lowIsFrom ? 'start' : 'end' };
    }
    return out;
  }

  run(c: Record<string, any>) {
    c = this.prep(c);
    const doc = this.doc;
    const raw = () => doc.raw();
    const push = (op: string, x: object) => { this.changes.push({ op, ...x }); };
    switch (c.op) {
      case 'move': case 'turn': case 'setBase': return this.item(c);
      case 'item.copy': {
        const id = this.itemId(c.id);
        const keys = ['at', 'by'].filter((k) => c[k] !== undefined);
        if (keys.length !== 1) this.fail('give exactly one of at, by', keys[1] ?? 'at');
        const to = keys[0] === 'at' ? { at: this.pt(c.at, 'at') } : { by: this.pt(c.by, 'by') };
        if (c.as !== undefined && doc.findItem('@' + c.as)) this.fail('alias already in use', 'as');
        const r = ops.copyItem(doc, id, to, this.bool(c.drop_refs, 'drop_refs'), c.name === undefined ? undefined : this.str(c.name, 'name'));
        push(c.op, r);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'item.add': {
        const target = this.itemTarget(c);
        const r = itemOps.addItem(doc, target, this.itemFields(c));
        push(c.op, r);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'item.set': {
        const id = this.itemId(c.id);
        if (c.ha !== undefined) {
          const r = setHa(doc, doc.findItem(id)!.path, c.ha);
          if (onlyHa(c, ['id'])) { push(c.op, { id, ...r }); return this.bind(c, { kind: 'item', id }); }
        }
        const r = itemOps.setItem(doc, id, { ...this.itemFields(c, true), dropRefs: this.bool(c.drop_refs, 'drop_refs') });
        push(c.op, r);
        this.rebind(r.from, r.id);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'item.replace': {
        const id = this.itemId(c.id);
        push(c.op, replaceItem(doc, id, this.itemFields(c, true)));
        return this.bind(c, { kind: 'item', id });
      }
      case 'item.drop-down': {   // #1001
        const id = this.itemId(c.id), before = doc.findItem(id)!.item, r = dropDown(doc, id);
        push(c.op, { id, ...r });
        this.touched.set(id, { before: this.touched.get(id)?.before ?? before, after: doc.get(doc.findItem(id)!.path) });
        return this.bind(c, { kind: 'item', id });
      }
      case 'item.to-feature': {   // #861
        const id = this.itemId(c.id), r = itemToFeature(doc, id, this.unlocks);
        push(c.op, r.change);
        for (const [k, t] of this.aliases) if (t.kind === 'item' && t.id === id) this.aliases.delete(k);
        return this.bind(c, { kind: 'feature', i: r.i } as any);
      }
      case 'item.delete': {
        const id = this.itemId(c.id);
        push(c.op, ops.deleteItem(doc, id, this.bool(c.drop_refs, 'drop_refs')));
        for (const [k, t] of this.aliases) if (t.kind === 'item' && t.id === id) this.aliases.delete(k);
        return;
      }
      case 'group.move': case 'group.copy': case 'group.delete': {      // a whole selection (#209)
        if (this.explicit) for (const r of [c.refs, c.fixed].flat()) if (r !== undefined && groupOps.groupTarget(raw(), r).derived) this.fail(`derived ID '${r}' requires --expect from inspect`, 'refs');
        if (c.op === 'group.move') return push(c.op, groupOps.moveGroup(doc, c.refs, this.pt(c.by, 'by'), c.fixed));
        if (c.op === 'group.copy') return push(c.op, groupOps.copyGroup(doc, c.refs, this.str(c.floor, 'floor'), this.optPt(c.by, 'by')));
        const r = groupOps.deleteGroup(doc, c.refs, this.bool(c.drop_refs, 'drop_refs'));
        push(c.op, r.change);
        for (const p of r.pins) this.changes.push({ ...p });
        this.aliases.clear();      // places have shifted: name things again
        return;
      }
      case 'structure.mirror': {      // #210
        if (this.explicit) for (const r of [c.refs].flat()) if (groupOps.groupTarget(raw(), r).derived) this.fail(`derived ID '${r}' requires --expect from inspect`, 'refs');
        if (!Array.isArray(c.refs) || !c.refs.length) this.fail('refs are walls and rooms', 'refs');
        if (!Array.isArray(c.line) || c.line.length !== 2) this.fail('line is [[x, y], [x, y]]', 'line');
        return push(c.op, mirrorOps.mirrorStructure(doc, c.refs, [this.pt(c.line[0], 'line'), this.pt(c.line[1], 'line')], !!this.bool(c.copy, 'copy'), this.frames));
      }
      case 'item.mirror-shape': return push(c.op, mirrorOps.mirrorItemShape(doc, this.itemOrAlias(c.id)));
      case 'select.align': case 'select.distribute': case 'select.mirror': case 'select.move': {      // #210, #422
        const p = selectOps.planSelect(raw(), c, `select${this.changes.length}_`);
        for (const o of p.ops) this.run(o as Record<string, any>);
        return push(c.op, { ...p.notes, ...(p.skipped ? { skipped: p.skipped } : {}) });
      }
      case 'house.init': {
        const r = ops.initHouse(doc, c.name);
        return push(c.op, { ...r, ...settings.seedHouse(doc, { language: c.language, defaults: c.defaults }) });
      }
      case 'grid.set': case 'car.set': case 'twin.set': { const { op: _o, as: _a, ...fields } = c; return push(c.op, settings.setViewerData(doc, c.op.slice(0, -4) as 'grid' | 'car' | 'twin', fields)); }
      case 'energy.set': { const { op: _o, as: _a, ...fields } = c; return push(c.op, setEnergy(doc, fields)); }
      case 'people.set': return push(c.op, setPeople(doc, c.people));
      case 'house.set': return push(c.op, settings.setHouse(doc, { name: c.name, language: c.language, defaults: c.defaults, corner_boards: c.corner_boards }));
      case 'inspect.ignore': return push(c.op, settings.setIgnore(doc, c.key, c.on));
      case 'ha.relink': {
        const id = (v: unknown, name: string) => { if (typeof v !== 'string' || !/^[a-z_]+\.[a-z0-9_]+$/.test(v)) throw new OpError(`${name} is an entity id such as light.hall`, name); return v; };
        const from = id(c.entity, 'entity'), to = id(c.to, 'to');
        if (from === to) throw new OpError('to is the same entity', 'to');
        const places = relink(doc, from, to);
        if (!places) throw new OpError(`the house file does not name ${from}`, 'entity');
        return push(c.op, { entity: from, to, places });
      }
      case 'rule.set': return push(c.op, settings.setRule(doc, c));
      case 'note.set': return push(c.op, setNote(doc, { ...c, id: typeof c.id === 'string' ? this.itemOrAlias(c.id) : c.id }));
      case 'id.set': {   // #815
        if (this.explicit && typeof c.id === 'string' && (/\[/.test(c.id) || (doc.findItem(c.id) && String(doc.findItem(c.id)!.item.id ?? '') !== c.id))) this.fail('derived ID requires --expect from inspect', 'id');
        const r = setId(doc, typeof c.id === 'string' && c.id.startsWith('@') ? this.markRef(c.id) : c.id, c.to);
        push(c.op, r);
        this.rebind(r.from, r.id);
        return;
      }
      case 'floor.set': { const { op: _o, as: _a, floor, ...fields } = c; return push(c.op, settings.setFloor(doc, this.str(floor, 'floor'), fields)); }
      case 'site.set': { const { op: _o, as: _a, ...fields } = c; return push(c.op, settings.setSite(doc, fields)); }
      case 'foundation.set': { const { op: _o, as: _a, ...fields } = c; return push(c.op, foundationOps.setFoundation(doc, fields)); }
      case 'hidden.add': case 'hidden.set': case 'hidden.delete': { const { as: _a, ...rest } = c as any; return push(c.op, hiddenOps.hiddenCommand(doc, rest, { len: (v, f, signed) => this.len(v, f, signed), wall: (v, f) => this.wall(v, f), unlocks: this.unlocks }).change); }
      case 'part.add': case 'part.set': case 'part.remove': case 'part.delete': { const { as: _a, ...rest } = c as any; return push(c.op, partOps.partCommand(doc, rest)); }
      case 'section.add': case 'section.set': case 'section.delete': { const { as: _a, ...rest } = c as any; return push(c.op, sectionOps.sectionCommand(doc, rest as sectionOps.SectionCommand)); }
      case 'parcel.set': case 'parcel.corner.add': case 'parcel.corner.set': case 'parcel.corner.delete': case 'parcel.side.set': case 'parcel.delete': {
        const { as: _a, ...rest } = c as any;
        return push(c.op, parcelOps.parcelCommand(doc, rest as parcelOps.ParcelCommand, (v, f) => this.len(v, f, true)));
      }
      case 'limit.set': case 'limit.delete': {      // #687
        const { as: _a, ...rest } = c as any;
        return push(c.op, limitOps.limitCommand(doc, rest as limitOps.LimitCommand, (v, f) => this.len(v, f, true)));
      }
      case 'sheet.add': case 'sheet.set': case 'sheet.delete': case 'sheet.view.add': case 'sheet.view.set': case 'sheet.view.delete': { const { as: _a, ...rest } = c as any; return push(c.op, sheetOps.sheetCommand(doc, rest as sheetOps.SheetCommand)); }
      case 'view.add': case 'view.set': case 'view.move': case 'view.delete': { const { as: _a, ...rest } = c; return push(c.op, viewOps.viewCommand(doc, rest as viewOps.ViewCommand)); }
      case 'floor.insert': case 'floor.delete': case 'floor.move':
        return push(c.op, floorOps.floorCommand(doc, c as floorOps.FloorCommand, (v, f) => this.optLen(v, f)));
      case 'floor.copy': {
        const id = (v: unknown, f: string) => (v === undefined ? undefined : this.str(v, f));
        return push(c.op, copyFloor(doc, { from: this.str(c.from, 'from'), above: id(c.above, 'above'), below: id(c.below, 'below'), id: id(c.id, 'id'), name: id(c.name, 'name'), height: this.optLen(c.height, 'height'), gap: this.optLen(c.gap, 'gap'), what: c.what, openings: c.openings }));
      }
      case 'floor.add':
        return push(c.op, ops.addFloor(doc, { id: c.id, z: this.optLen(c.z, 'z', true), height: this.optLen(c.height, 'height'), name: c.name === undefined ? undefined : this.str(c.name, 'name'), facade: floorOps.facadeValue(c.facade) }));
      case 'wall.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        if ((c.points !== undefined) === (c.from !== undefined || c.to !== undefined)) this.fail('give from and to, or points', 'points');
        if (c.points !== undefined && !Array.isArray(c.points)) this.fail('points is a list of [x, y]', 'points');
        const pts: P2[] = c.points !== undefined ? c.points.map((p: unknown) => this.pt(p, 'points')) : [this.pt(c.from, 'from'), this.pt(c.to, 'to')];
        if (pts.length < 2) this.fail('a wall needs two points', 'points');
        for (const k of ['bulge', 'through']) if (c[k] !== undefined && (pts.length > 2 || c.closed)) this.fail(`${k} curves one wall: give it with from and to`, k);
        const thickness = this.optLen(c.thickness, 'thickness');
        if (thickness !== undefined && (thickness < ops.WALL_THICKNESS.min || thickness > ops.WALL_THICKNESS.max)) this.fail(ops.WALL_THICKNESS.message, 'thickness');
        if (c.material !== undefined) this.str(c.material, 'material');
        if (c.finish !== undefined && (typeof c.finish !== 'object' || c.finish === null || Array.isArray(c.finish))) this.fail('finish is a mapping of side to material', 'finish');
        const n0 = (raw().floors[fi].walls ?? []).length;
        if (c.id !== undefined) { ops.checkWallId(raw(), c.id, undefined); if (pts.length > 2 || c.closed) this.fail('id names one wall: give it with from and to (or set ids with wall.set)', 'id'); }
        const added = ops.addWalls(doc, fi, pts, { thickness, outer: this.bool(c.outer, 'outer'), material: c.material, finish: c.finish, closed: this.bool(c.closed, 'closed') });
        for (const a of added) push(c.op, a);
        // extend, top, facade and out go on the new walls as wall.set would put them
        const extras: Record<string, unknown> = {};
        for (const k of ['extend', 'top', 'height', 'facade', 'out', 'bulge', 'through']) if (c[k] !== undefined) extras[k] = k === 'through' ? this.pt(c[k], k) : k === 'extend' ? this.bool(c[k], k) : k === 'bulge' ? this.len(c[k], k, true) : k === 'top' || k === 'height' ? this.len(c[k], k, true) : this.str(c[k], k);
        if (Object.keys(extras).length) added.forEach((_, k) => ops.setWall(doc, { fi, wi: n0 + k }, extras));
        if (c.id !== undefined) ops.setWall(doc, { fi, wi: n0 }, { id: c.id });   // its stable id (#128)
        added.forEach((a, k) => { const id = stableIds.ensureStableId(doc, 'wall', ['floors', fi, 'walls', n0 + k]); if (id) (a as Record<string, unknown>).stable = id; });   // durable ids (D5)
        if (this.bool(c.split, 'split')) {                 // walls split where the new ones meet them (#363)
          const change = this.changes[this.changes.length - added.length];
          const r = splitJoints(doc, fi, (raw().floors[fi].walls as unknown[]).map((_, i) => i), this.unlocks, new Set(added.map((_, k) => n0 + k)));
          if (r.split.length) change.split = r.split;
          if (r.skipped.length) change.skipped = r.skipped;
          for (const p of r.pins) this.changes.push({ ...p });
        }
        return this.bind(c, added.map((_, k) => ({ kind: 'wall' as const, fi, wi: n0 + k })));
      }
      case 'wall.move-end': {
        const t = this.wall(c.wall);
        if (c.end !== 'from' && c.end !== 'to') this.fail('end is "from" or "to"', 'end');
        push(c.op, { id: ops.wallSrc(raw(), t), ...ops.moveWallEnd(doc, t, c.end, this.pt(c.at, 'at'), this.bool(c.detach, 'detach'), this.bool(c.keep_rooms, 'keep_rooms')) });
        this.stamp('wall', t);
        return this.bind(c, { kind: 'wall', ...t });
      }
      case 'wall.move': {
        const t = this.wall(c.wall);
        push(c.op, { id: ops.wallSrc(raw(), t), ...ops.moveWall(doc, t, this.pt(c.by, 'by'), this.bool(c.detach, 'detach'), this.bool(c.keep_rooms, 'keep_rooms')) });
        this.stamp('wall', t);
        return this.bind(c, { kind: 'wall', ...t });
      }
      case 'wall.set': {
        const t = this.wall(c.wall);
        const fields: Record<string, unknown> = {};
        for (const k of ops.WALL_FIELDS) {
          if (c[k] === undefined) continue;
          fields[k] = c[k] !== null && k === 'thickness' ? this.len(c[k], k) : c[k] !== null && (k === 'top' || k === 'height' || k === 'bulge') ? this.len(c[k], k, true) : c[k] !== null && k === 'through' ? this.pt(c[k], k) : c[k];
        }
        if (!Object.keys(fields).length) this.fail(`give a field to set: ${ops.WALL_FIELDS.join(', ')}`, 'wall');
        push(c.op, { id: ops.wallSrc(raw(), t), ...ops.setWall(doc, t, fields) });
        if (fields.id !== null) this.stamp('wall', t);   // id: null takes its id away
        return this.bind(c, { kind: 'wall', ...t });
      }
      case 'wall.paint': {
        const t = this.wall(c.wall);
        push(c.op, { id: ops.wallSrc(raw(), t), ...ops.paintWall(doc, t, this.str(c.side, 'side'), this.str(c.material, 'material'), c.at === undefined ? null : this.len(c.at, 'at')) });
        this.stamp('wall', t);
        return this.bind(c, { kind: 'wall', ...t });
      }
      case 'paint': {                 // #1004: one part of anything, as far as asked
        const name = (v: unknown) => (typeof v === 'string' && v.startsWith('@') ? this.markRef(v) : v), list = (v: unknown) => (Array.isArray(v) ? v.map(name) : name(v));
        const { op: _o, ...r } = paint(doc, { ...c, target: list(c.target), fixed: list(c.fixed) }, { explicit: this.explicit && ![c.target].flat().every((v) => typeof v === 'string' && v.startsWith('@')), len: (v, f) => this.len(v, f) });
        return push(c.op, { ...r });
      }
      case 'wall.split': {
        const t = this.wall(c.wall);
        if ((c.at === undefined) === (c.point === undefined)) this.fail('give at or point', 'at');
        let at: number;
        if (c.at !== undefined) at = this.len(c.at, 'at');
        else {
          const w = raw().floors[t.fi].walls[t.wi], [a, b] = Array.isArray(w) ? [[w[0], w[1]], [w[2], w[3]]] : [w.from, w.to];
          const p = this.pt(c.point, 'point'), L = Math.hypot(b[0] - a[0], b[1] - a[1]), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
          if (Math.abs((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]) > 0.5) this.fail(`point [${p}] is not on or next to the wall`, 'point');
          at = Math.round(((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) * 1000) / 1000;
        }
        if (this.bool(c.preview, 'preview')) {          // a dry run: the conflicts at the cut, nothing changes (#212)
          const conflicts = wallEdit.splitConflicts(doc, t, at);
          try { return push(c.op, { preview: true, ok: true, conflicts, would: ops.splitWall(HouseDocument.parse(doc.toString()), t, at).change }); }
          catch (e) { if (!(e instanceof ops.OpError)) throw e; return push(c.op, { preview: true, ok: false, conflicts, error: e.message }); }
        }
        const r = ops.splitWall(doc, t, at);
        push(c.op, r.change);
        for (const p of r.pins) this.changes.push({ ...p });
        return this.bind(c, { kind: 'wall', fi: t.fi, wi: r.wi });
      }
      case 'wall.split-joints': {
        if ((c.wall === undefined) === (c.floor === undefined)) this.fail('give wall or floor', 'wall');
        const t = c.wall === undefined ? null : this.wall(c.wall);
        const fi = t ? t.fi : ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        const r = splitJoints(doc, fi, t ? [t.wi] : ((raw().floors[fi].walls ?? []) as unknown[]).map((_, i) => i), this.unlocks);
        push(c.op, { ...(t ? { id: ops.wallSrc(raw(), t) } : {}), split: r.split, skipped: r.skipped });
        for (const p of r.pins) this.changes.push({ ...p });
        if (t) this.bind(c, { kind: 'wall', ...t });
        return;
      }
      case 'wall.offset': case 'wall.extend': case 'wall.trim': {   // #212
        const r = wallEdit.wallEditCommand(doc, c, this);
        push(c.op, r.change);
        for (const p of r.pins) this.changes.push({ ...p });
        if (r.change.preview) return;
        if (c.op !== 'wall.offset' || r.change.new === undefined) this.stamp('wall', { fi: r.fi, wi: r.wis[0] });
        return this.bind(c, r.wis.map((wi) => ({ kind: 'wall' as const, fi: r.fi, wi })));
      }
      case 'wall.align-floor': return push(c.op, alignOps.floorAlignCommand(doc, c as alignOps.FloorAlignCommand));
      case 'wall.delete': {
        const t = this.wall(c.wall);
        const r = ops.deleteWall(doc, t, this.bool(c.drop_refs, 'drop_refs'));
        push(c.op, r.change);
        for (const p of r.pins) this.changes.push({ ...p });
        return this.shift(t);
      }
      case 'opening.add': {
        const t = this.wall(c.wall);
        if (!['door', 'window', 'open'].includes(c.kind)) this.fail('kind is door, window or open', 'kind');
        if (c.door !== undefined && (c.kind !== 'door' || typeof c.door !== 'object' || Array.isArray(c.door) || c.door === null)) this.fail('door {name, entity, hinge, opens, swing ...} is for a door', 'door');
        if (c.covering !== undefined && (c.kind !== 'window' || typeof c.covering !== 'object' || Array.isArray(c.covering) || c.covering === null)) this.fail('covering {type, side, material, entity} is for a window', 'covering');
        if (c.style !== undefined) {   // #357: checked before the opening goes in
          const why = styleOps.openingStyleProblem(doc, c.style, c.kind, !!c.shape && c.shape !== 'rect');
          if (why) this.fail(why, 'style');
        }
        const r = ops.addOpening(doc, t, c.kind, this.position(c) as ops.At, {
          width: this.optLen(c.width, 'width'), sill: this.optLen(c.sill, 'sill', true), head: this.optLen(c.head, 'head', true), frame: this.bool(c.frame, 'frame'), door: c.door,
          shape: c.shape, rise: this.optLen(c.rise, 'rise'), points: c.points, covering: c.covering,
        });
        const { j, ...change } = r;
        if (c.style !== undefined) styleOps.setOpeningStyle(doc, { ...t, j }, c.style);
        if (c.window_well !== undefined) setWindowWell(doc, { ...t, j }, c.window_well);   // #890
        push(c.op, change);
        this.stamp('opening', { ...t, j });
        return this.bind(c, { kind: 'opening', fi: t.fi, wi: t.wi, j });
      }
      case 'opening.move': {
        const t = this.opening(c.opening);
        push(c.op, ops.moveOpening(doc, t, this.position(c, true)));
        this.stamp('opening', t);
        return this.bind(c, { kind: 'opening', ...t });
      }
      case 'opening.set': {
        const t = this.opening(c.opening);
        if (c.ha !== undefined) {
          const r = setHa(doc, ['floors', t.fi, 'walls', t.wi, 'openings', t.j], c.ha);
          if (onlyHa(c, ['opening'])) { push(c.op, r); return this.bind(c, { kind: 'opening', ...t }); }
        }
        if (c.kind !== undefined && !['door', 'window', 'open'].includes(c.kind)) this.fail('kind is door, window or open', 'kind');
        if (c.anchor !== undefined && !['start', 'centre', 'end'].includes(c.anchor)) this.fail('anchor is start, centre or end', 'anchor');
        const flip = c.flip === undefined ? [] : Array.isArray(c.flip) ? c.flip : [c.flip];
        if (!flip.every((f: unknown) => f === 'hinge' || f === 'swing')) this.fail('flip is "hinge", "swing" or both', 'flip');
        if (c.door !== undefined && c.door !== null && (typeof c.door !== 'object' || Array.isArray(c.door))) this.fail('door is a mapping (null removes it)', 'door');
        if (c.covering !== undefined && c.covering !== null && (typeof c.covering !== 'object' || Array.isArray(c.covering))) this.fail('covering is a mapping (null removes it)', 'covering');
        if (c.entity !== undefined) {      // a window's contact (#323)
          const path = ['floors', t.fi, 'walls', t.wi, 'openings', t.j], had = doc.get([...path, 'entity']);
          if ((c.kind ?? (doc.get(path) as any)?.type) !== 'window') this.fail('entity is a window\'s contact; a door\'s is door: {entity}', 'entity');
          if (c.entity === null) {
            if (had && !this.bool(c.drop_refs, 'drop_refs')) this.fail(`the window is bound to ${had}; give drop_refs: true to remove the binding`, 'entity');
            if (had !== undefined) doc.remove([...path, 'entity']);
          } else if (!ENTITY_ID.test(this.str(c.entity, 'entity'))) this.fail('entity is a Home Assistant entity id like binary_sensor.window', 'entity');
          else doc.set([...path, 'entity'], c.entity);
          if (Object.keys(c).every((k) => ['op', 'as', 'opening', 'entity', 'drop_refs'].includes(k))) { push(c.op, { id: `${raw().floors[t.fi].id}.walls[${t.wi}].openings[${t.j}]`, fields: ['entity'] } as any); this.stamp('opening', t); return this.bind(c, { kind: 'opening', ...t }); }
        }
        const nul = (k: string) => (c[k] === null ? null : this.optLen(c[k], k, true));
        // #357 opening styles: the old style off first and the new one on after the rest, so a kind change and its style go together
        if (c.style === null || (c.style !== undefined && c.kind !== undefined)) styleOps.setOpeningStyle(doc, t, null);
        push(c.op, ops.setOpening(doc, t, {
          kind: c.kind, width: this.optLen(c.width, 'width'), anchor: c.anchor, sill: nul('sill'), head: nul('head'),
          frame: c.frame === null ? null : this.bool(c.frame, 'frame'), door: c.door, flip, dropRefs: this.bool(c.drop_refs, 'drop_refs'),
          shape: c.shape as ops.OpeningFields['shape'], rise: nul('rise'), points: c.points, covering: c.covering,
        }));
        if (c.style !== undefined && c.style !== null) styleOps.setOpeningStyle(doc, t, c.style);
        if (c.window_well !== undefined) setWindowWell(doc, t, c.window_well);   // #890
        this.stamp('opening', t);
        return this.bind(c, { kind: 'opening', ...t });
      }
      case 'opening.delete': {
        const t = this.opening(c.opening);
        const r = ops.deleteOpening(doc, t, this.bool(c.drop_refs, 'drop_refs'));
        push(c.op, r.change);
        for (const p of r.pins) this.changes.push({ ...p });
        return this.shift(t);
      }
      case 'room.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        for (const k of ['key', 'name', 'ceiling', 'area', 'temperature', 'humidity', 'co2', 'pm25', 'voc'] as const) if (c[k] !== undefined) this.str(c[k], k);
        if (c.material !== undefined && c.material !== null) this.str(c.material, 'material');
        const r = ops.addRoom(doc, fi, this.shape(c), { key: c.key, name: c.name, material: c.material, ceiling: c.ceiling, area: c.area, temperature: c.temperature, humidity: c.humidity, co2: c.co2, pm25: c.pm25, voc: c.voc });
        push(c.op, r);
        this.stamp('room', { fi, key: r.id });
        return this.bind(c, { kind: 'room', fi, key: r.id });
      }
      case 'room.reshape': { const t = this.room(c); push(c.op, ops.reshapeRoom(doc, t, this.shape(c))); this.stamp('room', t); return this.bind(c, { kind: 'room', fi: t.fi, key: t.key }); }
      case 'room.move-side': {
        const t = this.room(c);
        if ((c.sides !== undefined) === (c.side !== undefined || c.by !== undefined)) this.fail('give side and by, or sides', 'side');
        const list: any[] = c.sides === undefined ? [{ side: c.side, by: c.by }] : c.sides;
        if (!Array.isArray(list) || list.length < 1 || list.length > 2 || list.some((s) => !s || typeof s !== 'object')) this.fail('sides is one or two of {side, by}', 'sides');
        const sides = list.map((s) => {
          if (typeof s.side !== 'string' && typeof s.side !== 'number') this.fail('side is n, e, s, w or an edge index', 'side');
          return { side: s.side as string | number, by: this.len(s.by, 'by', true) };
        });
        push(c.op, ops.moveRoomSide(doc, t, sides, this.bool(c.keep_walls, 'keep_walls')));
        this.stamp('room', t);
        return this.bind(c, { kind: 'room', fi: t.fi, key: t.key });
      }
      case 'room.rename': { const t = this.room(c); push(c.op, ops.renameRoom(doc, t, c.name)); this.stamp('room', t); return this.bind(c, { kind: 'room', fi: t.fi, key: t.key }); }
      case 'room.set': { const t = this.room(c); const { op: _o, as: _a, room: _r, floor: _f, ...fields } = c; push(c.op, roomOps.setRoom(doc, t, fields)); if (!onlyHa(c, ['room', 'floor'])) this.stamp('room', t); return this.bind(c, { kind: 'room', fi: t.fi, key: t.key }); }
      case 'room.delete': { const t = this.room(c); return push(c.op, ops.deleteRoom(doc, t, this.bool(c.drop_refs, 'drop_refs'))); }
      case 'lamp.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        const r = ops.addLamp(doc, fi, { kind: c.kind === undefined && c.mesh === false ? undefined : this.str(c.kind, 'kind'), at: this.optPt(c.at, 'at'), points: lampPoints(c) ?? this.pts(c.points, 'points'), entity: this.optStr(c.entity, 'entity'),
          z: this.optLen(c.z, 'z', true), out: this.optStr(c.out, 'out'), name: this.optStr(c.name, 'name'), watts: this.optLen(c.watts, 'watts'), ...lampExtra(c) });
        if (c.segments !== undefined) setSegments(doc, r.id, c.segments);
        push(c.op, r);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'lamp.set': {
        if (c.ha !== undefined) {
          const id = this.itemOrAlias(c.id), r = setHa(doc, doc.findItem(id)!.path, c.ha);
          if (onlyHa(c, ['id'])) { push(c.op, { id, ...r }); return this.bind(c, { kind: 'item', id }); }
        }
        const r = ops.setLamp(doc, this.itemOrAlias(c.id), { kind: c.kind === undefined ? undefined : this.str(c.kind, 'kind'), at: this.optPt(c.at, 'at'), points: lampPoints(c) ?? this.pts(c.points, 'points'),
          entity: this.optStr(c.entity, 'entity'), z: this.optNullLen(c.z, 'z', true), out: this.optStr(c.out, 'out'), name: this.optStr(c.name, 'name'), watts: this.optNullLen(c.watts, 'watts'), ...lampExtra(c), dropRefs: this.bool(c.drop_refs, 'drop_refs') });
        if (c.segments !== undefined) setSegments(doc, r.id, c.segments, this.bool(c.drop_refs, 'drop_refs'));
        push(c.op, r);
        this.rebind(r.from, r.id);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'lamp.delete': case 'device.delete': {
        const id = this.itemOrAlias(c.id);
        push(c.op, (c.op === 'lamp.delete' ? ops.deleteLamp : ops.deleteDevice)(doc, id, this.bool(c.drop_refs, 'drop_refs')));
        for (const [k, t] of this.aliases) if (t.kind === 'item' && t.id === id) this.aliases.delete(k);
        return;
      }
      case 'device.add': {
        const fi = c.floor === 'site' ? 'site' as const : ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        if (c.rot !== undefined && !Number.isFinite(c.rot)) this.fail('rot is degrees', 'rot');
        const r = ops.addDevice(doc, fi, { kind: this.str(c.kind, 'kind'), type: c.type === undefined ? undefined : this.str(c.type, 'type'), model: c.model === undefined ? undefined : this.str(c.model, 'model'), at: this.pt(c.at, 'at'), rot: c.rot,
          entity: this.optStr(c.entity, 'entity'), name: this.optStr(c.name, 'name'), size: c.size === undefined ? undefined : this.size(c.size), z: this.optLen(c.z, 'z', true), extra: deviceExtra(c) });
        push(c.op, r);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'device.set': {
        if (c.ha !== undefined) {
          const id = this.itemOrAlias(c.id), r = setHa(doc, doc.findItem(id)!.path, c.ha);
          if (onlyHa(c, ['id'])) { push(c.op, { id, ...r }); return this.bind(c, { kind: 'item', id }); }
        }
        if (c.rot !== undefined && c.rot !== null && !Number.isFinite(c.rot)) this.fail('rot is degrees', 'rot');
        const r = ops.setDevice(doc, this.itemOrAlias(c.id), { kind: c.kind === undefined ? undefined : this.str(c.kind, 'kind'), type: c.type === undefined ? undefined : this.str(c.type, 'type'), model: this.optStr(c.model, 'model'),
          at: this.optPt(c.at, 'at'), rot: c.rot, entity: this.optStr(c.entity, 'entity'), name: this.optStr(c.name, 'name'), size: c.size === undefined || c.size === null ? c.size : this.size(c.size),
          z: this.optNullLen(c.z, 'z', true), dropRefs: this.bool(c.drop_refs, 'drop_refs'), extra: deviceExtra(c) });
        push(c.op, r);
        this.rebind(r.from, r.id);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'sensor.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        if (c.kind !== 'motion' && c.kind !== 'leak' && c.kind !== 'power') this.fail('kind is motion, leak or power', 'kind');
        const r = ops.addSensor(doc, fi, c.kind, { at: this.optPt(c.at, 'at'), room: c.room === undefined ? undefined : this.str(c.room, 'room'), entity: this.optStr(c.entity, 'entity'), z: this.optLen(c.z, 'z', true), fov: c.fov as number, range: this.optLen(c.range, 'range'), facing: c.facing as number, targets: c.targets, zones: c.zones });
        if (c.label !== undefined) ops.setSensor(doc, r.t, { label: this.str(c.label, 'label') });
        push(c.op, r.change);
        return this.bind(c, { kind: 'sensor', ...r.t });
      }
      case 'sensor.set': {
        const t = this.sensor(c.sensor);
        if (c.ha !== undefined) {
          const r = setHa(doc, ['floors', t.fi, t.list, t.k], c.ha);
          if (onlyHa(c, ['sensor'])) { push(c.op, { id: ops.sensorSrc(raw(), t), ...r }); return this.bind(c, { kind: 'sensor', ...t }); }
        }
        if (c.label !== undefined) ops.setSensor(doc, t, { label: c.label === null ? null : this.str(c.label, 'label') });
        push(c.op, ops.setSensor(doc, t, { fov: c.fov as number | null | undefined, range: this.optNullLen(c.range, 'range'), facing: c.facing as number | null | undefined, targets: c.targets, zones: c.zones, kind: c.kind === undefined || c.kind === null ? c.kind : this.str(c.kind, 'kind'), at: this.optPt(c.at, 'at'), room: c.room === undefined ? undefined : this.str(c.room, 'room'), entity: this.optStr(c.entity, 'entity'),
          z: this.optNullLen(c.z, 'z', true), dropRefs: this.bool(c.drop_refs, 'drop_refs') }));
        return this.bind(c, { kind: 'sensor', ...t });
      }
      case 'sensor.delete': {
        const t = this.sensor(c.sensor);
        push(c.op, ops.deleteSensor(doc, t, this.bool(c.drop_refs, 'drop_refs')));
        return this.shiftSensor(t);
      }
      case 'stair.add': case 'stair.set': case 'stair.delete': {
        const r = stairOps.stairCommand(doc, c as stairOps.StairCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'stair.free': {   // #793
        const r = stairFreeOps.stairFree(doc, c, this.aliases as any);
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'underlay.set': case 'underlay.remove': { const { as: _a, ...rest } = c as underlayOps.UnderlayCommand; return push(c.op, underlayOps.underlayCommand(doc, rest as underlayOps.UnderlayCommand)); }
      case 'stairwell.set': {
        const r = wellOps.stairwellCommand(doc, c as wellOps.StairwellCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return this.bind(c, r.target);
      }
      case 'material.add': case 'material.set': case 'material.delete': case 'material.replace': case 'material.favourite':
        return push(c.op, materialOps.materialCommand(doc, c as materialOps.MaterialCommand));
      case 'component.add': case 'component.set': case 'component.rename': case 'component.delete': case 'component.use':
      case 'opening_style.add': case 'opening_style.set': case 'opening_style.rename': case 'opening_style.delete': case 'opening_style.use':   // #222
        return push(c.op, componentOps.componentCommand(doc, c as componentOps.ComponentCommand));
      case 'model.add': case 'model.set': case 'model.rename': case 'model.remove':
        return push(c.op, modelOps.modelCommand(doc, c as modelOps.ModelCommand));
      case 'feature.add': case 'feature.set': case 'feature.push': case 'feature.rotate': case 'feature.delete': case 'gate.add': case 'gate.set': case 'gate.delete': case 'ground.add': {
        const r = gardenOps.gardenCommand(doc, c as gardenOps.GardenCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'railing.add': case 'railing.set': case 'railing.delete': case 'railing.split': case 'railing.cut': case 'railing.join': case 'railing.point': case 'railing.free': {   // #762
        const r = railingOps.railingCommand(doc, c as gardenOps.GardenCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        // the features after one that went (delete, join) move up; after one put in (split) down
        const shift = (from: number, by: number, drop?: number) => {
          for (const [k, t] of this.aliases as Map<string, any>) {
            if (t.kind !== 'feature') continue;
            if (t.i === drop) this.aliases.delete(k); else if (t.i >= from) this.aliases.set(k, { ...t, i: t.i + by });
          }
        };
        if (r.removed !== undefined) shift(r.removed + 1, -1, r.removed);
        if ((c.op === 'railing.split' || c.op === 'railing.cut') && r.change.new) shift(r.target!.i, 1);
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'kitchen.add': case 'kitchen.set': case 'kitchen.move': case 'kitchen.remove': case 'kitchen.corner': case 'kitchen.style': case 'kitchen.layout': {   // #939
        const cmd = c.id === undefined ? c : { ...c, id: this.itemId(c.id) };
        const r = kitchenOps.kitchenCommand(doc, cmd as kitchenOps.KitchenCommand, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        if (c.op === 'kitchen.remove') { for (const [k, t] of this.aliases) if (t.kind === 'item' && t.id === cmd.id) this.aliases.delete(k); return; }
        return r.id ? this.bind(c, { kind: 'item', id: r.id }) : undefined;
      }
      case 'planting.add': case 'planting.set': case 'planting.erase': case 'planting.override': case 'planting.delete':
        return push(c.op, plantingOps.plantingCommand(doc, c as plantingOps.PlantingCommand, (v, f, signed) => this.len(v, f, signed)));
      case 'roof_window.add': case 'roof_window.set': case 'roof_window.remove':
      case 'roofwin.add': case 'roofwin.set': case 'roofwin.delete': {
        const r = roofWinOps.roofWinCommand(doc, c as roofWinOps.RoofWinCommand, this.aliases);
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'solar.add': case 'solar.set': case 'solar.remove': {   // #878
        const r = solarOps.solarCommand(doc, c as solarOps.SolarCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'balcony.add': case 'balcony.set': case 'balcony.delete': {
        const r = balconyOps.balconyCommand(doc, c as balconyOps.BalconyCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'electrical.add': case 'electrical.set': case 'electrical.delete': case 'circuit.add': case 'circuit.set': case 'circuit.delete':
      case 'circuit.assign': case 'circuit.link': case 'circuit.unlink': {   // #432
        const r = electricalOps.electricalCommand(doc, c as electricalOps.ElectricalCommand, (v, f, signed) => this.len(v, f, signed), (v, f) => this.wall(v, f));
        push(c.op, r.change);
        return;
      }
      case 'dimension.edit': return push(c.op, dimensionEdit(doc, c, this));   // #208
      case 'dimension.add': case 'dimension.set': case 'dimension.remove': {   // #227
        push(c.op, dimensionOps.dimensionCommand(doc, c, this));
        return;
      }
      case 'block.add': case 'block.set': case 'block.delete': case 'block.push': case 'block.cut.add': case 'block.cut.set': case 'block.cut.delete': {
        const r = blockOps.blockCommand(doc, c as blockOps.BlockCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'chimney.add': case 'chimney.set': case 'chimney.push': case 'chimney.delete': case 'chimney.opening.add': case 'chimney.opening.set': case 'chimney.opening.delete': case 'chimney.from': {   // #859
        const r = chimneyOps.chimneyCommand(doc, c as chimneyOps.ChimneyCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        solarOps.solarStillFits(doc, 'at');
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'void.add': case 'void.set': case 'void.delete': {   // #475
        const r = voidOps.voidCommand(doc, c as voidOps.VoidCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'roof.add': case 'roof.set': case 'roof.delete': case 'roof.level': case 'dormer.add': case 'dormer.set': case 'dormer.delete': {
        const r = roofOps.roofCommand(doc, c as roofOps.RoofCommand, this.aliases);
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'roof.move': case 'roof.turn': case 'roof.copy': {   // #872
        const r = roofPlaceCommand(doc, c as roofOps.RoofCommand, this.aliases, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return this.bind(c, r.target);
      }
      case 'building.add': case 'building.set': case 'building.delete': case 'building.settle': case 'building.pad': {
        const r = buildingOps.buildingCommand(doc, c as buildingOps.BuildingCommand, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'building.move': case 'building.copy': case 'building.turn': case 'building.place': {   // #601
        const r = shiftCommand(doc, c as { op: string }, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        this.frames.push(...r.frames);
        return this.bind(c, { kind: 'building', name: r.building });
      }
      case 'building.import': {   // #602
        const r = importBuilding(doc, c as { op: string }, (v, f, signed) => this.len(v, f, signed), this.say);
        push(c.op, r.change);
        return this.bind(c, { kind: 'building', name: r.building });
      }
      case 'building.from-shed': {   // #746: ordinary commands, so one undo step
        const p = planFromShed(doc, c as { op: string }), before = this.changes.length;
        this.itemId(c.item);        // the shed is the person's reference: that one is checked as theirs
        // the rest are made here, so their references by place need no --expect
        const own = this as unknown as { explicit: boolean }, was = this.explicit;
        own.explicit = false;
        try { for (const sub of p.commands) this.run(sub); } finally { own.explicit = was; }
        this.changes.length = before;
        push(c.op, p.change);
        return this.bind(c, { kind: 'building', name: p.name });
      }
      case 'building.refresh': {   // #641
        const r = refreshBuilding(doc, c as { op: string });
        push(c.op, r.change);
        return this.bind(c, { kind: 'building', name: r.building });
      }
      case 'canopy.add': case 'canopy.set': {
        const r = canopyOps.canopyCommand(doc, c as canopyOps.CanopyCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'terrain.import': return push(c.op, terrainLoad.terrainImport(doc, c, this.files, (v, f, signed) => this.len(v, f, signed)));
      case 'terrain.sculpt': case 'terrain.set': case 'terrain.point.add': case 'terrain.point.set': case 'terrain.point.delete': case 'terrain.line.add': case 'terrain.line.set': case 'terrain.line.delete': case 'terrain.set-height': case 'terrain.level': {
        const r = terrainOps.terrainCommand(doc, c as terrainOps.TerrainCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'confirm': case 'guess': case 'unmark': case 'unlock': {   // how sure a measurement is (#362)
        let cc = c as certaintyOps.CertaintyCommand;
        // an item, wall, opening or room added earlier in this batch, by its alias (#403: new things marked guessed)
        if (cc.op !== 'unlock' && typeof cc.id === 'string' && cc.id.startsWith('@')) cc = { ...cc, id: this.markRef(cc.id) };
        return push(c.op, certaintyOps.certaintyCommand(doc, cc).change);
      }
      case 'ramp.add': case 'ramp.set': case 'ramp.delete': {
        const r = rampOps.rampCommand(doc, c as rampOps.RampCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
    }
  }

  itemTarget(c: Record<string, any>): number | 'site' {
    if ((c.floor === undefined) === (c.site === undefined)) this.fail('give floor or site (not both)', 'floor');
    if (c.site !== undefined) { if (c.site !== true) this.fail('site is true', 'site'); return 'site'; }
    return ops.floorIndex(this.doc.raw(), this.str(c.floor, 'floor'));
  }
  /** The fields of an item.add / item.set, lengths parsed. */
  itemFields(c: Record<string, any>, set = false): itemOps.ItemFields {
    const f: itemOps.ItemFields = {};
    if (c.type !== undefined) f.type = this.str(c.type, 'type');
    if (c.model !== undefined) f.model = (set ? this.optStr(c.model, 'model') : this.str(c.model, 'model')) as string;
    if (c.id !== undefined && !set) f.id = this.str(c.id, 'id');
    if (c.at !== undefined) f.at = this.pt(c.at, 'at');
    if (c.rect !== undefined) {
      if (!Array.isArray(c.rect) || c.rect.length !== 4) this.fail('rect is [x0, y0, x1, y1]', 'rect');
      f.rect = c.rect.map((v: unknown) => this.len(v, 'rect', true));
    }
    if (c.rot !== undefined && c.rot !== null && !Number.isFinite(c.rot)) this.fail('rot is degrees', 'rot');
    if (c.rot !== undefined) f.rot = c.rot;
    if (c.z !== undefined) f.z = this.optNullLen(c.z, 'z', true);
    if (c.size !== undefined) {
      if (c.size !== null && (!Array.isArray(c.size) || (c.size.length !== 2 && c.size.length !== 3))) this.fail('size is [width, depth, height] in metres (the height may be left out)', 'size');
      f.size = c.size === null ? null : (c.size as unknown[]).map((x) => this.len(x, 'size'));
    }
    for (const k of ['material', 'name', 'entity'] as const) if (c[k] !== undefined) f[k] = this.optStr(c[k], k) as string | null;
    const extra: Record<string, unknown> = {};
    for (const k of itemOps.ITEM_EXTRA_KEYS) if (c[k] !== undefined) extra[k] = c[k];
    if (Object.keys(extra).length) f.extra = extra;
    return f;
  }

  size(v: unknown): number[] {
    if (!Array.isArray(v) || v.length !== 3) this.fail('size is [width, depth, height] in metres', 'size');
    return (v as unknown[]).map((x) => this.len(x, 'size'));
  }
  /** An item's uid changed (a lamp named after its entity): aliases follow. */
  rebind(from: string, to: string) {
    if (from === to) return;
    for (const [k, t] of this.aliases) if (t.kind === 'item' && t.id === from) this.aliases.set(k, { kind: 'item', id: to });
  }

  /** An item uid (or an alias of one from this batch) that exists now. */
  itemId(v: unknown): string {
    if (typeof v !== 'string' || !v.trim()) this.fail('expected an item ID', 'id');
    const alias = this.aliases.get(v);
    const id = alias?.kind === 'item' ? alias.id : v;
    if (!this.doc.findItem(id)) throw new ItemError(id, 'unknown item. Inspect the current revision for IDs', 'id');
    if (this.explicit && !alias && String(this.doc.findItem(id)!.item.id ?? '') !== id) throw new ItemError(id, 'derived ID requires --expect from inspect', 'id');
    return id;
  }

  item(c: Record<string, any>) {
    const doc = this.doc;
    if (typeof c.id !== 'string' || !c.id.trim()) this.fail('expected an item ID', 'id');
    if (c.op === 'move' && (!Array.isArray(c.at) || c.at.length !== 2 || !c.at.every(Number.isFinite))) this.fail('provide two finite coordinates in metres', 'at');
    if (c.op === 'turn' && !Number.isFinite(c.deg)) this.fail('expected finite degrees', 'deg');
    let id = c.id as string;
    const alias = this.aliases.get(id);
    if (alias?.kind === 'item') id = alias.id;
    if (alias?.kind === 'sensor' || ops.SENSOR_REF.test(id)) {
      // Sensors use source paths instead of item IDs.
      if (c.op !== 'move') this.fail(`a sensor cannot ${c.op === 'turn' ? 'turn' : 'take a base height'}; move it, or set its z with sensor.set`, 'op');
      const t = alias?.kind === 'sensor' ? { fi: alias.fi, list: alias.list, k: alias.k } : ops.parseSensorRef(doc.raw(), id, 'id');
      this.changes.push({ op: 'move', ...ops.moveSensor(doc, t, [c.at[0], c.at[1]]) });
      return this.bind(c, { kind: 'sensor', ...t });
    }
    const hit = doc.findItem(id);
    if (!hit) throw new ItemError(id, 'unknown item. Inspect the current revision for IDs', 'id');
    if (this.explicit && !alias && String(hit.item.id ?? '') !== id) throw new ItemError(id, 'derived ID requires --expect from inspect', 'id');
    if (c.as !== undefined && doc.findItem('@' + c.as)) throw new ItemError(id, 'alias already in use', 'as');
    this.bind(c, { kind: 'item', id });
    try {
      if (c.op === 'move') moveItem(doc, id, c.at);
      else if (c.op === 'setBase') setElevation(doc, hit.path, 'base', this.len(c.z, 'z', true));
      else {
        if (!itemPlace(hit.item)) throw new Error('this item has no rotation anchor');
        let skip = false;
        if (hit.item.rect && !hit.item.at) {
          if (c.deg % 90 !== 0) throw new Error('rectangles support quarter turns only');
          if (c.deg % 180 === 0) skip = true;
        }
        if (!skip && c.deg % 360 !== 0 && !turnSeat(doc, id, c.deg)) turnItem(doc, id, c.deg);
      }
      this.touched.set(id, { before: this.touched.get(id)?.before ?? hit.item, after: doc.get(hit.path) });
    } catch (e) {
      throw new ItemError(id, (e as Error).message);
    }
  }
}

const FIELDS: Record<string, string[]> = Object.fromEntries(COMMANDS.map((c) => [c.op, ['op', 'as', ...c.fields]]));

/** The lamp keys beyond the common ones (ops.addLamp / setLamp check them). */
function lampExtra(c: Record<string, unknown>): Record<string, any> {
  const out: Record<string, unknown> = {};
  for (const k of ops.LAMP_EXTRA_KEYS) if (c[k] !== undefined) out[k] = c[k];
  return out;
}
/** `points` with a height ([x, y, z]) as numbers; undefined when they are all plain [x, y]. */
function lampPoints(c: Record<string, unknown>): number[][] | undefined {
  const p = c.points;
  return Array.isArray(p) && p.some((q) => Array.isArray(q) && q.length === 3) ? p as number[][] : undefined;
}

/** A device command's viewer keys and paint (ops.DEVICE_EXTRA_KEYS) as given; null removes one. */
function deviceExtra(c: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const k of ops.DEVICE_EXTRA_KEYS) if (c[k] !== undefined) out[k] = c[k];
  return Object.keys(out).length ? out : undefined;
}

/** An operation in the one documented spelling (#862). Also taken: `.remove` for `.delete` and back, `type` for
 *  `kind` and back where the operation has only the other, and `floor` for `material` on room.set when it names no
 *  floor. Anything else comes back as it is, so what was accepted before means what it meant. */
function spelled(value: Record<string, unknown>, doc: HouseDocument): Record<string, unknown> {
  let c = value;
  const op = String(c.op);
  if (!FIELDS[op]) {
    const other = op.replace(/\.(delete|remove)$/, (_, v) => (v === 'delete' ? '.remove' : '.delete'));
    if (other !== op && FIELDS[other]) c = { ...c, op: other };
  }
  const fields = FIELDS[String(c.op)];
  if (!fields) return value;
  for (const [given, known] of [['type', 'kind'], ['kind', 'type']] as const) {
    if (c[given] === undefined || c[known] !== undefined || fields.includes(given) || !fields.includes(known)) continue;
    const { [given]: v, ...rest } = c;
    c = { ...rest, [known]: v };
  }
  if (c.op === 'room.set' && c.material === undefined && typeof c.floor === 'string') {
    const raw = doc.raw() as any, floor = c.floor;
    if (!(raw?.floors ?? []).some((f: any) => String(f?.id) === floor) && new Materials(raw?.materials).has(floor)) {
      const { floor: material, ...rest } = c;
      c = { ...rest, material };
    }
  }
  return c;
}

function targetOf(c: Record<string, unknown>): string {
  for (const k of ['id', 'wall', 'opening', 'sensor', 'room', 'view', 'floor', 'name', 'target']) if (typeof c[k] === 'string') return c[k] as string;
  return '';
}

/** Each unknown material with the entry that holds it, whatever position that entry has now. */
function unknownUses(tree: Tree) {
  return materialOps.unknownMaterials(tree.raw).map((use) => {
    let n = use.at.length;
    while (!tree.byPath.has(pathKey(use.at.slice(0, n)))) n--;   // the root is always there
    return { use, key: `${tree.byPath.get(pathKey(use.at.slice(0, n)))!.token} ${use.id}` };
  });
}

/** Called around each operation of a batch. `before` may return the operation to run instead, or throw to fail it. */
export interface CommandHooks {
  before?(index: number, command: Record<string, unknown>, doc: HouseDocument): Record<string, unknown> | void;
  after?(index: number, doc: HouseDocument): void;
  /** For a batch our own code built (#642): how many operations it may hold, instead of 100. Never taken from a
   *  request: the limit bounds how long one outside call can keep the program busy. */
  maxOps?: number;
  /** A template's names in the editor's language, for its own Add building and designs (#710). Without it, as for
   *  the command line and every proposal, they are English. Not part of any command. */
  say?: Say;
  /** The files the batch's commands name (terrain.import), read by the caller first: src/io/batch-files.ts. */
  files?: CommandFiles;
}

/** The message for an op that does not exist: the closest name, else the ops of the same family. */
function unknownOp(op: string): string {
  const names = COMMANDS.map((x) => x.op), hint = didYouMean(op, names);
  if (hint) return `unknown op '${op}'${hint}`;
  const family = op.split('.')[0], same = names.filter((n) => n.startsWith(family + '.'));
  return `unknown op '${op}'; ${same.length ? `${family} ops: ${same.join(', ')}` : 'see edit --help'} (edit --help <family> lists the rest)`;
}

// Caller owns the transaction. Use inside Editor.edit or on a temporary document.
export function applyCommands(doc: HouseDocument, batch: readonly EditCommand[], requireExplicit = false, hooks: CommandHooks = {}) {
  const max = hooks.maxOps ?? 100;
  if (!Array.isArray(batch) || !batch.length || batch.length > max) {
    throw new CommandError(-1, '', `expected an array of 1 to ${max} operations`);
  }
  const run = new Run(doc, requireExplicit);
  run.say = hooks.say;
  run.files = hooks.files;
  const unlocks = () => batch.flatMap((c: any) => c?.op !== 'unlock' ? [] : (Array.isArray(c.quantities) ? c.quantities : [c.quantities]).map((q: unknown) => parseUnlock(q, c.reconfirm === true)));
  try { run.unlocks = unlocks(); } catch { /* a bad entry is refused by its own op, or below */ }
  const certainty = certaintyGuard(doc);   // confirmed measurements (#362): refused below when changed without unlock
  // With unknown materials already in the file, follow each entry through the batch: its position may change.
  let tree = materialOps.unknownMaterials(doc.raw()).length ? firstTree(doc.raw()) : undefined;
  const unknownBefore = new Map<string, number>();
  if (tree) for (const { key } of unknownUses(tree)) unknownBefore.set(key, (unknownBefore.get(key) ?? 0) + 1);
  batch.forEach((value, i) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CommandError(i, '', 'expected command object');
    const c = spelled(value as Record<string, unknown>, doc);
    const target = targetOf(c);
    const fields = FIELDS[String(c.op)];
    if (!fields) throw new CommandError(i, target, unknownOp(String(c.op)), 'op');
    for (const key of Object.keys(c)) if (!fields.includes(key)) throw new CommandError(i, target, `unknown field '${key}' for ${c.op}${didYouMean(key, fields) || '; fields: ' + fields.join(', ')}`, key);
    if (c.as !== undefined && (typeof c.as !== 'string' || !/^[a-zA-Z][\w-]{0,40}$/.test(c.as))) {
      throw new CommandError(i, target, 'expected a short alias starting with a letter', 'as');
    }
    try {
      run.run(hooks.before?.(i, c, doc) ?? c);
      const off = takeRunsOff(doc);              // runs a shortened wall no longer carries (#654)
      if (off.length) Object.assign(run.changes[run.changes.length - 1]!, { runs_off: off });
      hooks.after?.(i, doc);
      if (tree) tree = nextTree(tree, doc.raw(), String(i)).tree;
    } catch (e) {
      if (e instanceof ItemError) throw new CommandError(i, e.target, e.message, e.field);
      if (e instanceof ops.OpError) throw new CommandError(i, target, e.message, e.field === 'at' && c.at === undefined ? (['centre', 'from_start', 'from_end'].find((k) => c[k] !== undefined) ?? e.field) : e.field, e.detail);
      throw new CommandError(i, target, (e as Error).message);
    }
  });
  const raw = doc.raw();
  const problems = validate(raw);
  const last = batch.length - 1;
  doc.check();   // once a batch, dry runs too: a wrong parsed file (#657) is refused before anyone reads the answer
  if (problems.length) throw new CommandError(last, targetOf(batch[last] as any), problemText(problems));
  try { doc.house(); } catch (e) { throw new CommandError(last, targetOf(batch[last] as any), (e as Error).message); }
  // a material the house does not define, in an entry that did not use it that often before
  const badMaterial = !tree ? materialOps.unknownMaterials(raw)[0] : unknownUses(tree).find(({ key }) => {
    const left = unknownBefore.get(key) ?? 0;
    unknownBefore.set(key, left - 1);
    return left < 1;
  })?.use;
  if (badMaterial) throw new CommandError(last, targetOf(batch[last] as any), materialOps.unknownMaterialText(badMaterial), badMaterial.key);
  try {
    const done = certaintyChange(certainty.finish(doc, [...unlocks(), ...run.frames]));
    if (done) run.changes.push(done);
  } catch (e) {
    if (!(e instanceof CertaintyError)) throw e;
    const ids = new Set(e.result.violations.map((v) => v.id));
    const at = batch.findIndex((c) => ids.has(targetOf(c as any)));
    const i = at >= 0 ? at : last;
    throw new CommandError(i, targetOf(batch[i] as any), e.message);
  }
  const changes: Record<string, unknown>[] = [...run.changes];
  for (const [id, { before, after }] of run.touched) {
    const fields: Record<string, unknown> = {};
    for (const key of ['at', 'rect', 'rot', 'points', 'z']) {
      if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
      fields[key] = key === 'points' ? { count: after.points.length } : after[key];
    }
    if (Object.keys(fields).length) changes.push({ id, fields });
  }
  return changes;
}

/** Apply a batch to a copy of the text. The source may be empty (start with house.init). */
export function stageCommands(sourceText: string, commands: readonly EditCommand[], requireExplicit = false, hooks: CommandHooks = {}) {
  const document = HouseDocument.parse(sourceText);
  const changes = applyCommands(document, commands, requireExplicit, hooks);
  const warnings: string[] = [];
  normalize(document.raw(), { warnings });
  return { document, changes, warnings };
}
