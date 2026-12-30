import { mark as moment, stage } from './perf.ts';
import { fieldUnit, showLength, saidIn } from '../core/display-units.ts';
import { askYes } from './ask-dialog.ts';
import { roofsByBuilding } from './building-view.ts';
import { inherited, objectClass, summarize, type Fallback } from '../core/inherit.ts';
import { mark, materialName, shownValue } from './inherited-field.ts';
import { openRepeat, repeatable } from './tool-repeat.ts';
import { componentSection, openingStyleRow } from './panel-components.ts';
import { doorFormNotes, doorOpensRow } from './door-opens.ts';   // #778
import { openingShapeRow } from './opening-looks.ts';   // #883, #884
import { openingFormOf } from './opening-style-picker.ts';   // #547
import { holderOf, mergedThing } from './component-logic.ts';
import { wallActions } from './tool-wall-edit.ts';
import { voidSections } from './panel-void.ts';
import { stairSections } from './panel-stair.ts';
import { blockSections } from './panel-block.ts';
import { chimneySections } from './panel-chimney.ts';
import { relatedSection } from './related-panel.ts';
import { mountFieldCopy } from './field-copy.ts';
import { inventorySection } from './panel-records.ts';
import { openIsland, openWiden } from './fits.ts';
import { openLayouts } from './fits-layouts.ts';
import { DEVICE_KINDS, DEVICE_TYPE, FACING_LAMPS, LAMP_KINDS, POWER_KINDS, arcOfWall } from '../core/edit-ops.ts';
import type { Floor, Room, WallArc } from '../core/spec.ts';
import { FLOOR_FIELDS } from '../core/ops/settings.ts';
import { isDeviceSelection } from './tool-devices.ts';
import { isPointSelection } from './electrical-view.ts';
import { circuitsSection, pointSection } from './panel-electrical.ts';
import { sensorViewSection } from './panel-coverage.ts';
import { robotSection } from './panel-robot.ts';
import { audioSection } from './panel-audio.ts';
import { belongsSection } from './belongs-ui.ts';
import { arrangeSections, groupOfTitle, inGroup } from './panel-sections.ts';
import { multiSections, type Target } from './panel-multi.ts';
import { lookSection } from './look-chooser.ts';
import { bandSection } from './panel-bands.ts';
import { unitsRows } from './panel-kitchen.ts';
import { treeKindRow } from './panel-tree.ts';   // #782
import { kitchenRunSection } from './panel-kitchen-run.ts';
import { lampLightSection } from './panel-lighting.ts';
import { showsHaArea } from './ha-line.ts';
import { itemWord } from './words.ts';
// The properties panel: the selected entry's keys from the house file, editable in place (numbers,
// lists of numbers, materials as a picker of library ids and colours, true/false, text). With
// nothing selected: the current floor's settings, adding an item or a floor.

import { elevation as itemElevation, elevationInspector } from './elevation.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { ITEM_SET_FIELDS } from '../core/ops/item.ts';
import { unknownMaterialText } from '../core/ops/material.ts';
import { furnitureLibrary, type PlaceItem } from './library.ts';
import { aiReady } from './ai-task.ts';
import { furnishButton, selectedRoom } from './ai-furnish.ts';
import { colourRows, colourSection, warmColours, type ColourUi } from './panel-colours.ts';
import { materialsLibrary, materialField } from './materials-library.ts';
import { roomSummary } from './room-list.ts';
import { countsAsSelect } from './panel-areas.ts';   // #882
import { floorAboveSection } from './panel-floor-above.ts';
import { editCeilings } from './ceiling-follow.ts';
import { floorButtons } from './panel-floor-settings.ts';
import { floorAlignSection, wallFloorRows } from './floor-align-ui.ts';
import { endReplace, replaceable, replaceBanner, replaceEscape, replaceWith, startReplace } from './replace-item.ts';
import { pieceButton, piecesOf } from './piece-open.ts';   // #856
import { buildupSection } from './panel-buildup.ts';
import { attention, houseHead, SIZE_LABELS } from './panel-house.ts';
import { openHouseSettings } from './house-settings-ways.ts';
import { houseProblem } from './file-problem.ts';
import { alternativesSection } from './alternatives-panel.ts';
import { houseWork } from './house-work.ts';
import { floorSources, historyOwns, installSection, provenanceSection } from './panel-history.ts';
import { infoSection, modelSize } from './element-info.ts';
import { typeOptions } from './catalogue.ts';
import { UNIT_SIZES } from '../geom/kitchen-unit.ts';
import YAML from 'yaml';
import { LIBRARY } from '../geom/materials.ts';
import type { Path } from './document.ts';
import type { Editor, Selection } from './editor.ts';
import { itemPlace, wallLine } from './edits.ts';
import { icon } from './icons.ts';
import { showNavigator } from './navigator.ts';
import { editRefusal, leastSize, keepFocus, MIXED, numberField, textField, watchFocus, type Field, type NumberRule, type Refusal } from './controls.ts';
import { mountHaField } from './ha-picker.ts';
import { describe, fmt, openingTitle } from './inspector.ts';
import { beyondTrail, trail } from './trail-view.ts';
import { collapsible } from './panel-layout.ts';
import { openFrontView } from './section-view.ts';
import { openingPresets } from './tool-opening-presets.ts';
import { keepCentred } from './panel-rules.ts';
import { linkSection } from './panel-links.ts';
import { linkPiece, techRows, type TechUi } from './panel-tech.ts';
import { flipDoor } from './door-flip.ts';
import { exitRoom, isIsolated, isolateRoom } from './room-view.ts';
import { featureSections, isFeaturePath, siteOverview } from './panel-site.ts';
import { attachedRailingOf, makeRailingEditable } from './railing-actions.ts';
import { designsSection } from './designs-panel.ts';
import { canBeHouse } from '../core/ops/from-shed.ts';
import { housesSection, makeHouseOfShed } from './houses-panel.ts';
import { drawableUid, makeDrawnArea } from './drawn-area.ts';
import { makePart } from './house-parts-ui.ts';
import { tryoutSection } from './tryout-panel.ts';
import { gardenRows } from './panel-garden-later.ts';   // #1014
import { isPlantType } from '../core/plant-identity.ts';
import { plantingSections } from './panel-planting.ts';
import { isPlantingPath } from './planting-logic.ts';
import { terrainSections } from './panel-terrain.ts';
import { isRampPath, rampSections } from './panel-ramp.ts';
import { balconySections, canopySections, isBalconyPath, type PieceUi } from './panel-pieces.ts';
import { isTerrainPath } from './terrain-edit.ts';
import { roofLook } from './panel-roof.ts';
import { bayRoofCommand, docHouse, roofSection } from './tool-roof.ts';
import { roofPart, roofRef } from '../core/roof-level.ts';
import { cornerBlock, cornerWallRows } from './panel-corners.ts';
import { COVERING_COLOURS } from '../geom/coverings.ts';
import { t } from './i18n.ts';
import { windowWellSection } from './panel-window-well.ts';
import { inBrackets, written } from './shortcuts.ts';

/** A floor's sizes: what it may set over the house's defaults, shown with where each comes from (#346). */
const FLOOR_SIZES = ['height', 'wall', 'outer_wall', 'sill', 'head', 'door_height', 'door_width', 'window_width', 'cut'] as const;

const KIND_WORD: Record<string, string> = { wall: t('Wall'), room: t('Room'), item: t('Item'), stair: t('Stairs'), void: t('Floor opening'), roof: t('Roof') };
const SIDES: Record<string, string> = { n: t('North face'), s: t('South face'), e: t('East face'), w: t('West face'), left: t('Left face'), right: t('Right face') };

const MATERIAL_KEYS = new Set(['material', 'floor', 'ceiling', 'facade', 'plinth', 'frame', 'fabric', 'soft', 'metal', 'legs', 'bedding', 'stripe', 'gables', 'gutters', 'ground', 'roof']);
/** The file keys that hold metres: their fields under Advanced take units ("35 cm"). */
const METRE_KEYS = new Set(['thickness', 'top', 'offset', 'width', 'sill', 'head', 'z', 'height', 'cut', 'knee', 'wall', 'outer_wall', 'door_height', 'door_width', 'window_width', 'facade_from', 'slab', 'from', 'to', 'at', 'size', 'rect', 'points']);
/** Units after a Properties field that are counts, not metres. */
const COUNTS = new Set(['units', 'doors']);
const TEXT_KEYS = new Set(['name', 'key', 'id', 'entity', 'area', 'label', 'type', 'kind', 'model', 'house', 'sensor', 'hinge', 'opens', 'up', 'ridge', 'low', 'out']);

export function materialIds(ed: Editor): string[] {
  return [...new Set([...Object.keys(ed.raw?.materials ?? {}), ...Object.keys(LIBRARY)])];
}

/** The colour a material reference shows as (for its swatch). */
export function swatchColor(ed: Editor, ref: string): string {
  if (/^#[0-9a-f]{6}$/i.test(ref)) return ref;
  const own = ed.raw?.materials?.[ref];
  if (own?.color) return own.color;
  const like = own?.like ?? ref;
  return LIBRARY[like]?.[1] ?? 'transparent';
}

export type PanelTab = 'properties' | 'furniture' | 'materials' | 'house' | 'tree';

export interface PanelActions {
  remove: () => void;
  /** A selected room's "Split room" and "Merge with…" (#421). */
  splitRoom?: () => void;
  mergeRoom?: () => void;
  place: PlaceItem;
  /** Arm the Paint tool with a material (the Materials tab); `armed` is what it paints with now. */
  paint: (material: string) => void;
  armed: () => string;
  /** Show this floor (the trail's first step). */
  floor?: (i: number) => void;
  /** Show and select an element of the house (the Materials tab's places). */
  show: (s: Selection) => void;
  /** The active tool's name: the place and paint tools keep their tab. */
  tool: () => string;
  /** the review of a room scan, while it is on (#389): it takes the panel */
  scan?: () => HTMLElement | null;
  /** A tab was asked for: the phone's sheet opens (#577). */
  shown?: () => void;
}

/** The panel on the right: three tabs. Properties is the inspector for the selection (or the paint
 *  tool's picker), Furniture the catalogue, House the floor, its rooms and settings. */
export class Panel {
  tab: PanelTab = 'house';
  private shown: Selection | null = null;
  private rejected = false;
  private fieldId = 0;

  // Native blur commits through the same change handlers as Tab, synchronously,
  // while the keyboard gesture can still open the browser's file picker.
  commitPending(): boolean {
    const field = document.activeElement;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) || !(this.el.contains(field) || field.closest('#house-settings'))) return true;
    this.rejected = false;
    const typed = field.value;
    field.blur();
    // Some specialized controls (elevation, HA search) restore the previous
    // value themselves. Never overwrite that feedback with a save success.
    if (!this.rejected && field.isConnected && field.value !== typed) {
      this.reject(t('Edit reverted. Check the field before saving.'));
    }
    // A shared control keeps a refused value in the field, with its message beside it (#207).
    if (!this.rejected && field.isConnected && field.getAttribute('aria-invalid') === 'true') this.reject(t('Check the marked field before saving.'));
    return !this.rejected;
  }

  private reject(message: string): void {
    this.rejected = true;
    this.ed.toast(message);
  }

  constructor(private el: HTMLElement, private ed: Editor, private actions: PanelActions) {
    watchFocus(el);
    mountFieldCopy(ed);                   // copy a field's value and paste it in another (#335)
    // Let autocomplete consume keys first. Notes keep their native multiline behaviour.
    fieldKeys(this.el);
    // a change that also moves the selection tells of both, the selection first: drawn once, for the change (#776)
    // and several changes made in one go (Delete, #786) are drawn once, when all are made
    const draw = () => this.render();
    ed.on((what) => { if (what !== 'status' && what !== 'model' && !(what === 'selection' && ed.settling)) ed.whenChanged(draw); });
    ed.on(what => {
      if (what !== 'model') return;
      if (ed.ready) warmColours();
      if (ed.ready && this.el.querySelector('.err[data-build]')) return this.render();      // it builds after all: a missing file came (#813)
      // the sound estimates come from the built house, which is only now up to date (#325)
      if (this.tab !== 'house' && this.tab !== 'tree' && ed.selection && ['speaker', 'listening'].includes((ed.doc?.get(ed.selection.path) as any)?.kind)) return this.render();
      const size = this.el.querySelector('.model-size');
      if (size) size.textContent = modelSize(ed,this.tab === 'house' ? null : ed.selection);
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('#panel-tabs [data-tab]')) b.onclick = () => this.setTab(b.dataset.tab as PanelTab);
  }

  setTab(tab: PanelTab): void {
    this.actions.shown?.();
    this.tab = tab;
    this.render();
    document.getElementById('panel-body')?.scrollTo({ top: 0 });
  }

  private readonly drawLate = () => this.render();

  /** Rebuild the tab; the control with the keyboard focus keeps it (#207). */
  render(): void {
    if (this.ed.soon(this.drawLate)) return void this.el.replaceChildren();       // a house is opening: drawn once, when its build is under way, and never the last house's fields over this one (#787)
    const restore = this.tab === 'tree' ? null : keepFocus(this.el);      // the tree stays as it is, focus and all
    stage('panel', () => this.draw());
    if (this.ed.doc) moment('panels drawn');       // the first time, for the opening report
    restore?.();
  }

  private draw(): void {
    const ed = this.ed;
    const s = ed.selection, tool = this.actions.tool();
    // A new selection shows its properties (not while placing: each placed item is selected);
    // deselecting goes back to the house.
    if (s !== this.shown) {
      if (this.tab === 'tree') { /* it marks the selection itself (#215) */ }
      else if (s && tool !== 'place') this.tab = 'properties';
      else if (!s && this.tab === 'properties' && tool !== 'paint') this.tab = 'house';
      this.shown = s;
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>('#panel-tabs [data-tab]')) {
      const on = b.dataset.tab === this.tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    const paint = document.getElementById('paint-options');
    if (paint) paint.hidden = this.tab !== 'properties';
    if (this.tab !== 'furniture') endReplace();
    if (ed.alternative) return void this.el.replaceChildren(alternativesSection(ed, true));      // looked at, not edited (#388)
    const scan = this.actions.scan?.();                 // the review of a room scan (#389)
    if (scan) { if (this.el.firstChild !== scan || this.el.childElementCount > 1) this.el.replaceChildren(scan); return; }
    if (this.tab === 'tree' && ed.doc) return showNavigator(ed, this.el);
    this.el.innerHTML = '';
    this.fieldId = 0;                        // the same ids after a re-render: keepFocus finds the field
    if (!ed.doc) return;
    if (this.tab === 'furniture') return this.renderLibrary();
    if (this.tab === 'materials') return void this.el.append(materialsLibrary(ed, m => { this.actions.paint(m); this.render(); }, this.actions.armed, () => this.render(), x => { this.actions.show(x); this.setTab('materials'); }));
    if (this.tab === 'house') return this.renderHouse();
    if (!s) {
      if (tool !== 'paint') {
        const go = btn(t('House'), () => this.setTab('house'));
        go.className = 'link';
        this.el.append(h('p', { class: 'sub empty-hint' }, t('Select a wall, an opening, a room or an item to see its properties here, or open the '), go, '.'));
      }
      return;
    }
    this.renderInspector(s);
  }

  // --- the inspector: plain sections with units; the raw keys under Advanced (step 9) ----------------
  private renderInspector(s: Selection): void {
    const ed = this.ed, doc = ed.doc!;
    const value: any = doc.get(s.path);
    const d = describe(ed, s);
    const room = s.kind === 'room' ? roomSummary(value, ...builtRoom(ed, s.path)) : null;
    const ic = h('span', { class: 'ic' });
    ic.append(icon(d.icon));
    const several = ed.selected.length > 1;      // only what they all have (panel-multi.ts)
    this.el.append(h('div', { class: 'ihead' }, ic, h('div', {}, h('h3', {}, several ? t('Selected · {n}', { n: ed.selected.length }) : d.title),
      h('div', { class: 'where' }, trail(ed, s, (fi) => { ed.select(null); if (fi !== null) this.actions.floor?.(fi); this.setTab('house'); }),
        h('span', { class: 'more' }, several ? '' : beyondTrail(ed, s, d.where))))));
    if (room) {
      this.el.append(h('div', { class: 'room-details' },
        h('strong', {}, room.measured),
        ...(showsHaArea(ed.raw, () => this.render()) ? [h('span', {}, t('Home Assistant area · ') + (room.haArea || t('Unassigned')))] : [])));
      if (room.error) this.el.append(h('div', { class: 'err' }, room.error));
    }
    const obj = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    for (const u of ed.badMaterials) {
      if (s.path.every((p, i) => u.at[i] === p)) this.el.append(h('div', { class: 'err', 'data-bad-material': u.id }, unknownMaterialText(u)));
    }
    const start = this.el.childElementCount;     // from here on: sorted into the five sections (#216)
    if (obj && !several && ['opening','room','item'].includes(s.kind)) {
      const info = infoSection(ed, s.path, obj, s);
      inGroup(info.querySelector('.model-size'), 'geometry');
      this.el.append(inGroup(info, 'relationships'));
    }
    if (several) this.el.append(...multiSections({
      ed, row: (l, ...c) => this.row(l, ...c), targets: (key) => this.targets(s, key), inheritNum: (...a) => this.inheritNum(...a),
      inheritMat: (...a) => this.inheritMat(...a), inheritSize: (x) => this.inheritSize(x), write: (...a) => this.write(...a),
      mark: (...a) => this.markRow(...a), materialInput: (...a) => this.materialInput(...a), corners: (walls) => cornerWallRows(this.pieceUi(() => {}), walls), colours: (only) => colourRows(this.colourUi(), ed.selected, only) }));
    const friendly = several || (obj ? this.sections(s, obj) : false);
    const links = several ? null : linkSection(ed, s);   // #213: distances, stair alignment, wanted area
    if (links) this.el.append(inGroup(links, s.kind === 'room' ? 'geometry' : 'relationships'));
    const comp = componentSection(ed, s);         // the component it follows, inherited and overridden keys (#547, #549: with several, they write to all)
    if (comp) this.el.append(inGroup(comp, 'relationships'));
    const owner = several ? null : belongsSection(ed, s);   // #857
    if (owner) this.el.append(inGroup(owner, 'relationships'));
    if (!several) for (const [sec, group] of [[installSection(ed, s, () => this.render()), 'ha'], [provenanceSection(ed, s), 'geometry'], [inventorySection(ed, s, () => this.render()), 'relationships']] as const) if (sec) this.el.append(inGroup(sec, group));   // #430
    // Advanced: the file's own keys, as they are written, with "add a key" and × to remove a key.
    const adv = h('details', { class: 'adv' }) as HTMLDetailsElement;
    adv.dataset.path = s.path.join('.');
    if (friendly) collapsible(adv, 'advanced');
    else adv.open = true;                        // all there is to edit
    adv.append(h('summary', {}, t('Advanced')), h('div', { class: 'sub path' }, s.path.join(' › ')));
    const elevation = s.kind === 'item' && !!itemElevation(doc, s.path);
    if (obj) this.fields(adv, s.path, elevation ? Object.fromEntries(Object.entries(obj).filter(([k]) => k !== 'z')) : obj, s);
    else this.field(adv, s.path, s.kind === 'wall' ? 'line' : String(s.path[s.path.length - 1]), value);
    if (obj) this.addKey(adv, s.path);
    const related = several ? null : relatedSection(ed, s, this.actions.show, () => this.render());
    if (related) this.el.append(inGroup(related, 'relationships'));
    if (!several) this.el.append(adv);
    arrangeSections(this.el, start, adv);
    if (several) adv.remove();                   // file keys are one thing's
    const act = h('div', { class: 'actions' });
    if (!several && s.kind === 'item' && s.uid && itemPlace(value)) {
      act.append(iconBtn('turn', t('Turn 90°'), () => ed.edit((d) => applyCommands(d, [{op:'turn',id:s.uid!,deg:90}]))), btn(t('Turn −90°'), () => ed.edit((d) => applyCommands(d, [{op:'turn',id:s.uid!,deg:-90}]))));
    }
    if (several && replaceable(ed)) act.append(this.replaceButton());
    if (!several && s.kind === 'item' && s.uid && s.path[0] === 'site' && s.path[1] === 'outdoor' && value && canBeHouse(value)) {   // #746
      const b = btn(t('Make this a house'), () => void makeHouseOfShed(ed, s.uid!));
      b.dataset.act = 'make-house';
      act.append(b);
    }
    if (!several && drawableUid(ed)) {   // #861
      const uid = drawableUid(ed)!, b = btn(t('Make it a drawn area'), () => makeDrawnArea(ed, uid));
      b.dataset.act = 'make-drawn';
      b.title = t('Turn it into a drawn area or line, to reshape it by its points');
      act.append(b);
    }
    if (!several && s.kind === 'wall') act.append(btn(t('Front view'), () => openFrontView(ed, s)));
    { const part = btn(t('Make a part…'), () => void makePart(ed)); part.dataset.act = 'make-part'; part.title = t('Name the selected things as a part of the house, e.g. an extension, to show, hide or plan it together'); act.append(part); }   // #843
    if (s.kind === 'room' && s.path[0] === 'floors' && ed.selected.length === 1) {   // #345: only this room, and back
      const only = isIsolated(ed, s), b = btn(only ? t('Show whole house') : t('Isolate room'), () => { only ? exitRoom(ed) : isolateRoom(ed, s); });
      b.dataset.act = 'isolate-room';
      act.append(b);
    }
    if (s.kind === 'room' && this.actions.splitRoom && s.path[0] === 'floors') {
      const split = btn(t('Split room'), () => this.actions.splitRoom!()), merge = btn(t('Merge with…'), () => this.actions.mergeRoom!());
      split.dataset.act = 'split-room';
      merge.dataset.act = 'merge-room';
      act.append(split, merge);
    }
    if (s.kind === 'room' && s.path[0] === 'floors' && ed.selected.length === 1) {   // #462: does it fit?
      const b = btn(t('Fit an island…'), () => openIsland(ed, s));
      b.dataset.act = 'fit-island';
      const l = btn(t('Suggest layouts…'), () => openLayouts(ed, s));                // #394: the furniture it has
      l.dataset.act = 'suggest-layouts';
      act.append(b, l);
    }
    if (s.kind === 'room' && selectedRoom(ed) && aiReady()) act.append(furnishButton(ed));   // #419
    if (s.kind === 'opening' && value?.type === 'door' && ed.selected.length === 1) {
      const b = btn(t('Make it wider…'), () => openWiden(ed, s));
      b.dataset.act = 'widen-door';
      act.append(b);
    }
    if (!several && s.kind === 'roof' && !ed.vp.roof) {   // #872: its handles are at the roof level
      const b = btn(t('Edit roof'), () => ed.openRoof(s));
      b.dataset.act = 'edit-roof';
      act.append(b);
    }
    if (!several && s.kind === 'opening') act.append(btn(t('Select wall'), () => ed.select(ed.selectionFrom({ src: s.wall }))));
    if (repeatable(ed)) {   // #854: copies along a line, the same place for every kind that can be copied
      const b = btn(t('Repeat'), () => openRepeat(ed));
      b.dataset.act = 'repeat';
      act.append(b);
    }
    const del = iconBtn('trash', several ? t('Delete selected') : t('Delete {what}', { what: (s.kind === 'opening' || (s.kind === 'roof' && roofPart(s.path)) ? d.title : isPointSelection(s) ? t('Point') : isPlantingPath(s.path) ? t('Planting') : KIND_WORD[s.kind] ?? t('this')).toLowerCase() }), () => this.actions.remove());
    del.classList.add('danger');
    del.title = t('Delete (Del)');
    del.append(h('kbd', {}, t('Del')));
    act.append(del);
    this.el.append(act);
  }

  /** The friendly sections for a kind; false when it has none (the raw keys show instead). */
  private sections(s: Selection, v: any): boolean {
    const ed = this.ed, p = s.path;
    const holder = holderOf(p);
    if (holder && holder.kind !== 'railing') v = mergedThing(ed.raw, v, holder.kind);   // its component's keys show too (#547; a lamp's or stair's too)
    const add = (title: string, ...rows: (HTMLElement | null | false)[]) => {
      const kids = rows.filter(Boolean) as HTMLElement[];
      if (kids.length) this.el.append(inGroup(h('div', { class: 'sec' }, h('h4', {}, title), ...kids), groupOfTitle(title)));
    };
    if (isBalconyPath(p) && ed.selected.length === 1 && balconySections(this.pieceUi(add), s, v, attachedRailingOf(ed, s))) return true;   // #797
    if (p[0] === 'floors' && p[2] === 'balconies' && p.length === 4) {
      // #762: a balcony's railing as a railing of its own, to drag and split like walls; the balcony's keys still show
      const from = attachedRailingOf(ed, s);
      if (from) {
        const b = btn(t('Make railing editable'), () => makeRailingEditable(ed, from));
        b.dataset.makeEditable = '';
        b.title = t('Turn this railing into railings of their own at the same place and height, to drag, split and change like walls (one undo step)');
        add(t('Railing'), b);
      }
      return false;
    }
    if (isPointSelection(s)) {      // a socket or switch, and the circuits (#435)
      this.el.append(pointSection(ed, s));
      const circuits = circuitsSection(ed);
      if (circuits) this.el.append(inGroup(circuits, 'relationships'));
      return true;
    }
    if (isDeviceSelection(s)) {
      const list = p[2];
      const isLamp = list === 'lamps', isDevice = list === 'devices', isPower = list === 'power';
      const update = (fields: Record<string, unknown>) => {
        const cmd = s.uid ? { op: isLamp ? 'lamp.set' : 'device.set', id: s.uid, ...fields }
          : { op: 'sensor.set', sensor: s.src, ...fields };
        let id: string | undefined;
        if (ed.edit(d => { const result = applyCommands(d, [cmd as EditCommand])[0]?.id; if (typeof result === 'string') id = result; }) && id && s.uid && id !== s.uid) {
          ed.select(ed.selectionFrom({ uid: id }));
        }
        this.render();
      };
      const choose = (label: string, values: readonly string[], value: string, onChange: (choice: string) => void) => {
        const input = h('select', { 'aria-label': label }) as HTMLSelectElement;
        input.replaceChildren(...[...new Set([value, ...values])].map(k => new Option(k === 'listening' ? t('Listening place') : k, k)));
        input.value = value;
        input.onchange = () => onChange(input.value);
        return this.row(label, input);
      };
      const kinds = isLamp ? LAMP_KINDS : isDevice ? DEVICE_KINDS : isPower ? POWER_KINDS : null;
      if (kinds) {
        const current = v.kind ?? (isLamp ? 'ceiling' : isPower ? 'appliance' : '');
        add(t('Device'),
          choose(t('Kind'), kinds, current, kind => update({ kind, ...(isDevice && v.type === (DEVICE_TYPE[current] ?? 'box') ? { type: DEVICE_TYPE[kind] ?? 'box' } : {}) })),
          isLamp && FACING_LAMPS.includes(current) && choose(t('Faces'), ['n', 'e', 's', 'w'], v.out ?? 's', out => update({ out })), ...pieceButton(ed));
        const look = lookSection(ed, s, v, () => this.render());   // #459: how it looks, with pictures
        if (look) this.el.append(inGroup(look, 'appearance'));
        const robot = isDevice && robotSection(ed, s);   // #953
        if (robot) this.el.append(inGroup(robot, 'relationships'));
      }
      if (list === 'motion') add(t('Position'), inGroup(this.row(t('Room'), String(v.room ?? '')), 'relationships'),
        this.row(t('Height'), this.num([...p, 'z'], v.z, 'm')));
      const sound = audioSection(ed, s, v, update, () => this.render());   // #325: speakers and listening places
      if (sound) this.el.append(sound);
      if (isDevice && v.kind === 'listening') {      // a plan annotation (#325): nothing to bind or model
        this.el.append(h('p', { class: 'sub listening-note' }, t('Shown on the plan only: it is not part of the 3D house.')));
        return true;
      }
      const view = sensorViewSection(ed, s, v, update);   // field of view, range, direction (#392)
      if (view) this.el.append(view);
      if (isLamp) add(t('Mounting'), this.inheritNum(t('Height'), 'z', this.targets(s, 'z')) ?? this.row(t('Height'), this.num([...p, 'z'], v.z, 'm')));
      if (isLamp) this.el.append(inGroup(lampLightSection(ed, v, update, (key, label, unit, min, max) => this.inheritNum(label, key, this.targets(s, key), { unit, id: `lamp-${key}`, min, max })), 'appearance'));
      const key = isPower ? 'sensor' : 'entity';
      const domain = isLamp ? 'light' : isPower ? 'sensor' : isDevice ? undefined : 'binary_sensor';
      const entity = this.ha([...p, key], v[key], 'entity', domain);
      entity.onchange = () => {
        const value = entity.value.trim();
        if (value === (v[key] ?? '')) return;
        if (!value && v[key]) {
          void askYes(t('Remove the binding to {n}?', { n: v[key] }), t('Remove'), true).then((ok) => { if (ok) update({ entity: null, drop_refs: true }); else entity.value = v[key]; });
          return;
        }
        update({ entity: value || null, drop_refs: !value });
      };
      add(t('Home Assistant'), this.row(t('Entity'), entity), ...(isDevice ? techRows(this.techUi(p), v) : []));
      if (isDevice) {
        const model = h('input', { type: 'text', value: v.model ?? '', placeholder: t('lib:<id> or a .glb'), 'aria-label': t('Model') }) as HTMLInputElement;
        model.onchange = () => update({ model: model.value.trim() || null });
        add(t('Model'), this.row(t('Model'), model));
      }
      if (!isDevice) return true;
    }
    if (s.kind === 'roof') { for (const sec of [...roofSection(ed, s, () => this.render()), ...canopySections(this.pieceUi(add), s)]) this.el.append(sec); roofLook(this.pieceUi(add), s); return true; }
    if (s.kind === 'wall') {
      const l = wallLine(v);
      const arc = arcOfWall(v), len = l ? arc?.length ?? Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]) : null;
      add(t('Size'),
        len !== null && this.row(t('Length'), h('span', { class: 'ro' }, showLength(len, (m) => fmt(Math.round(m * 1000) / 1000) + ' m'))),
        this.inheritNum(t('Thickness'), 'thickness', this.targets(s, 'thickness')),
        ed.selected.length === 1 && this.curveRow(s, arc),
        ed.selected.length === 1 && !!arc && this.bayRoofRow(s),
        v.outer ? this.row(t('Top'), this.num([...p, 'top'], v.top, 'm', 'next floor')) : this.wallHeightRow(s, v.height),
        this.row(t('Kind'), this.seg([['inner', t('Inner')], ['outer', t('Outer')]], v.outer ? 'outer' : 'inner', k => this.set([...p, 'outer'], k === 'outer'))));
      if (Array.isArray(v.from) && Array.isArray(v.to)) add(t('Position'),
        this.row(t('Start'), this.num([...p, 'from', 0], v.from[0], 'x'), this.num([...p, 'from', 1], v.from[1], 'y')),
        this.row(t('End'), this.num([...p, 'to', 0], v.to[0], 'x'), this.num([...p, 'to', 1], v.to[1], 'y')));
      if (ed.selected.length === 1) add(t('Change|wall'), wallActions(ed, 'actions'));   // #433
      if (ed.selected.length === 1) add(t('Other floors'), ...wallFloorRows(ed, s));      // #774
      const faces = v.finish && typeof v.finish === 'object' && !Array.isArray(v.finish) ? Object.entries(v.finish).filter(([, m]) => typeof m === 'string') : [];
      add(t('Finish|surface'),
        this.inheritMat(t('Inside'), 'material', this.targets(s, 'material')),
        v.outer && (this.inheritMat(t('Façade'), 'facade', this.targets(s, 'facade')) ?? this.row(t('Façade'), ...this.mat([...p, 'facade'], v.facade, 'house façade', ''))),
        ...(v.outer ? colourRows(this.colourUi(), ed.selected, ['plinth']) : []),            // #999
        ...cornerWallRows(this.pieceUi(() => {}), [{ src: s.src, v }]),                    // #885
        ...faces.map(([side, m]) => this.row(SIDES[side] ?? side + ' face', ...this.mat([...p, 'finish', side], m as string))));
      if (ed.selected.length === 1) this.el.append(inGroup(bandSection(this.pieceUi(add), s, v, Number(v.top ?? docHouse(ed)?.floors[Number(p[1])]?.height ?? 2.5)), 'appearance'));   // #860
      const ops: any[] = Array.isArray(v.openings) ? v.openings : [];
      const list = h('div', { class: 'oplist' });
      ops.forEach((op, i) => {
        const b = btn('', () => ed.select(ed.openingSel(s.src!, i)));
        b.append(h('span', {}, openingTitle(op)), h('small', {}, saidIn(t('at {at} m · {width}', { at: fmt(Number(op?.offset ?? 0)), width: op?.width !== undefined ? t('{w} m wide', { w: fmt(Number(op.width)) }) : t('default width') }),
          [[fmt(Number(op?.offset ?? 0)), Number(op?.offset ?? 0)], [fmt(Number(op?.width ?? 0)), Number(op?.width ?? 0)]])));
        list.append(b);
      });
      if (!ops.length) list.append(h('div', { class: 'sub' }, t('None. Use Doors & windows{key} to add one.', { key: inBrackets('tool:openings') })));
      add(t('Doors & windows · ') + ops.length, list);
      return true;
    }
    if (s.kind === 'opening') {
      const door = v.door && typeof v.door === 'object' ? v.door : null;
      add(t('Kind'), this.row(t('Kind'), this.seg([['window', t('Window')], ['door', t('Door')], ['open', t('Opening')]], v.type ?? 'window', k => {
        // only a window has a covering (#479), and a door's style is no window's (#357): what the new kind cannot
        // have comes off in the same step
        const off = [k !== 'window' && 'covering', k === 'open' && 'window_well', k !== (v.type ?? 'window') && 'style', ...(k === 'door' ? ['shape', 'rise', 'points'] : [])].filter((key): key is string => !!key && v[key] !== undefined);
        if (!off.length) this.set([...p, 'type'], k);
        else this.outcome(ed.edit((d) => { for (const key of off) d.remove([...p, key]); d.set([...p, 'type'], k); }));
      })), doorOpensRow(ed, s, v), doorFormNotes(ed, s), openingShapeRow(ed, [s]), openingStyleRow(ed, s, v));
      add(t('Size'),
        this.inheritNum(t('Width'), 'width', this.targets(s, 'width')) ?? this.row(t('Width'), this.num([...p, 'width'], v.width, 'm')),
        v.type !== 'door' && (this.inheritNum(t('Sill'), 'sill', this.targets(s, 'sill')) ?? this.row(t('Sill'), this.num([...p, 'sill'], v.sill, 'm', fmt(0)))),
        v.type === 'door' && this.inheritNum(t('Leaf height'), 'door.height', this.targets(s, 'door.height')),
        this.inheritNum(t('Head'), 'head', this.targets(s, 'head')) ?? this.row(t('Head'), this.num([...p, 'head'], v.head, 'm')));
      add(t('Position'), this.row(t('From the start'), this.num([...p, 'offset'], v.offset, 'm', '0')));
      this.el.append(keepCentred(ed, s));      // #438
      this.el.append(openingPresets(ed, s));   // #49: type, width, height, sill presets and centre on wall
      const form = openingFormOf(ed.raw, v);   // two leaves or a sliding door (#357)
      const slides = !!form && form !== 'double' && form !== 'folding';
      if (door || form) add(t('Door'),
        this.row(t('Name'), this.text([...p, 'door', 'name'], door?.name, t('Door'))),
        this.row(slides ? t('Slides towards') : t('Hinge'), this.text([...p, 'door', 'hinge'], door?.hinge, 'start')),
        form !== 'pocket' && this.row(slides ? t('Side|door') : t('Opens to'), this.text([...p, 'door', 'opens'], door?.opens, 'side')),
        this.flipRow(form));
      if (v.type === 'door') add(t('Home Assistant'), this.row(t('Sensor'), this.ha([...p, 'door', 'entity'], door?.entity, 'entity', 'binary_sensor')),
        this.row(t('Lock|door'), this.ha([...p, 'door', 'lock'], door?.lock, 'entity', 'lock')));
      windowWellSection(this.pieceUi(add), s, v);   // #890
      if (v.type === 'door') this.colours(s);       // #999
      if ((v.type ?? 'window') === 'window') this.covering(p, v, add);
      return true;
    }
    if (s.kind === 'stair') { const read = stairSections({ ed, add, row: (l, ...c) => this.row(l, ...c), seg: (...a) => this.seg(...a) }, s); this.colours(s); return read; }   // #733, #999
    if (s.kind === 'void') return voidSections({ ed, add, row: (l, ...c) => this.row(l, ...c), seg: (...a) => this.seg(...a) }, s, v);
    if (/\.chimneys\[\d+\]$/.test(s.src ?? '')) return chimneySections({ ed, add, row: (l, ...c) => this.row(l, ...c), material: () => this.row(t('Material'), ...this.mat([...p, 'material'], v.material, 'chimney')) }, s);   // #859
    if (/\.blocks\[\d+\]$/.test(s.src ?? '')) return blockSections({ ed, add, row: (l, ...c) => this.row(l, ...c), material: () => this.row(t('Material'), ...this.mat([...p, 'material'], v.material, 'wall')) }, s, v);
    if (s.kind === 'room') {
      add(t('Room'),
        this.row(t('Name'), this.text([...p, 'name'], v.name, v.key)),
        this.row(t('Key'), this.text([...p, 'key'], v.key, '')));
      const summary = roomSummary(v, ...builtRoom(ed, p));
      add(t('Measurements'),
        this.row(t('Area'), h('span', {}, summary.measured)),
        'opened' in summary && summary.opened ? h('small', { class: 'room-open' }, summary.opened) : null,
        this.row(t('Boundary length'), h('span', { title: t('Along the inside of the walls, including door spans; not installed trim quantity') }, summary.perimeter)),
        h('small', {}, t('Includes door spans; not installed trim.')),
        this.row(t('Counts as'), countsAsSelect(docHouse(ed), s.src ?? '', v.counts_as, (c) => { if (c) this.set([...p, 'counts_as'], c); else this.unset([...p, 'counts_as']); })));
      add(t('Finish|surface'), this.inheritMat(t('Floor|surface'), 'floor', this.targets(s, 'floor'), 'none'), this.inheritMat(t('Ceiling|surface'), 'ceiling', this.targets(s, 'ceiling')));
      add(t('Home Assistant'),
        this.row(t('Area|ha'), this.ha([...p, 'area'], v.area, 'area')),
        this.row(t('Temperature'), this.ha([...p, 'temperature'], v.temperature, 'entity', 'sensor')),
        this.row(t('Humidity'), this.ha([...p, 'humidity'], v.humidity, 'entity', 'sensor')),
        this.row(t('CO₂'), this.ha([...p, 'co2'], v.co2, 'entity', 'sensor')),
        this.row(t('PM2.5'), this.ha([...p, 'pm25'], v.pm25, 'entity', 'sensor')),
        this.row(t('VOC'), this.ha([...p, 'voc'], v.voc, 'entity', 'sensor')));
      const bu = typeof p[1] === 'number' && typeof p[3] === 'number' ? buildupSection(ed, p[1], p[3]) : null;   // #37
      if (bu) this.el.append(inGroup(bu, 'appearance'));
      return true;
    }
    if (isTerrainPath(p)) {
      // a spot height, contour line or pad (site.terrain): panel-terrain.ts
      return terrainSections({ ed, add, row: (l, ...c) => this.row(l, ...c), num: (...a) => this.num(...a), text: (...a) => this.text(...a),
        mat: (...a) => this.mat(...a), seg: (...a) => this.seg(...a), set: (...a) => this.set(...a) }, s, v);
    }
    if (isRampPath(p)) {                     // a ramp (#771): panel-ramp.ts
      return rampSections({ ed, add, row: (l, ...c) => this.row(l, ...c), num: (...a) => this.num(...a), text: (...a) => this.text(...a),
        mat: (...a) => this.mat(...a), seg: (...a) => this.seg(...a), set: (...a) => this.set(...a) }, s, v);
    }
    if (isPlantingPath(p)) {                 // a planting (#448): panel-planting.ts
      return plantingSections({ ed, add, row: (l, ...c) => this.row(l, ...c), num: (...a) => this.num(...a), text: (...a) => this.text(...a),
        mat: (...a) => this.mat(...a), seg: (...a) => this.seg(...a), set: (...a) => this.set(...a) }, s, v);
    }
    if (s.kind === 'item' && isFeaturePath(p)) {
      // a garden feature (site.features): panel-site.ts
      if (v.type === 'deck' || v.type === 'terrace') this.colours(s);       // its top and sides (#999)
      return featureSections({ ed, add, row: (l, ...c) => this.row(l, ...c), num: (...a) => this.num(...a), text: (...a) => this.text(...a),
        mat: (...a) => this.mat(...a), seg: (...a) => this.seg(...a), set: (...a) => this.set(...a) }, s, v);
    }
    if (s.kind === 'item') {
      add(t('Item'), this.row(t('Name'), this.text([...p, 'name'], v.name, v.type ? itemWord(String(v.type)) : '')), this.row(t('Type'), h('span', { class: 'ro' }, v.type ? itemWord(String(v.type)) : '—'), ...(replaceable(ed) ? [this.replaceButton()] : []), ...pieceButton(ed)), ...[treeKindRow(ed, [s], (l, ...c) => this.row(l, ...c))].filter((x) => !!x));
      if (p[0] === 'site' && p[1] === 'outdoor' && s.uid && isPlantType(v.type)) add(t('Which plant'), gardenRows((m) => m.itemPlantRows(ed, s, v, (l, ...c) => this.row(l, ...c)) ?? []));
      kitchenRunSection(ed, s, v, add, (l, ...c) => this.row(l, ...c));   // #945
      const look = isDeviceSelection(s) ? null : lookSection(ed, s, v, () => this.render());      // a lamp drawn as a model (#493); a device's is above
      if (look) this.el.append(inGroup(look, 'appearance'));
      const pos = this.el.appendChild(h('div', { class: 'sec' }, h('h4', {}, t('Position'))));
      if (Array.isArray(v.at)) pos.append(this.row(t('At'), this.num([...p, 'at', 0], v.at[0], 'x'), this.num([...p, 'at', 1], v.at[1], 'y')),
        this.row(t('Turned'), this.num([...p, 'rot'], v.rot, '°', '0')));
      const elevation = elevationInspector(ed, s);
      if (elevation) pos.append(elevation);
      if (pos.childElementCount === 1) pos.remove();
      const size = this.inheritSize(this.targets(s, 'size'));
      if (size) add(t('Size'), size);
      else if (Array.isArray(v.size)) add(t('Size'), this.row(t('W × D × H'), ...v.size.slice(0, 3).map((x: number, i: number) => this.num([...p, 'size', i], x, ['w', 'd', 'h'][i]))));
      const options = typeOptions(v)?.filter(([, , kind]) => kind !== 'material');      // those are among the colours (#999)
      const units = () => unitsRows({ ed, count: () => this.row(t('Base units'), this.num([...p, 'units'], v.units, t('units'), 'default')),
        set: (x) => (x === null ? this.unset([...p, 'units']) : this.set([...p, 'units'], x)) }, v);   // #860
      if (options) add(t('Options'), ...options.map(([key, label, kind, extra]) => {
        const path = [...p, key];
        if (key === 'units') return units();
        if (kind === 'num') return this.row(label, this.num(path, v[key], String(extra ?? ''), 'default'));
        if (kind === 'width') return this.row(label, this.seg(extra as [string, string][], String(v.size?.[0] ?? ''), k => this.set([...p, 'size'], [Number(k), ...(v.size ?? UNIT_SIZES.base_door).slice(1)])));
        if (kind === 'list') {                       // whole numbers, comma separated; empty removes the key
          return this.row(label, ...textField<number[]>({
            id: fieldIdOf(path), label, value: Array.isArray(v[key]) ? v[key].join(', ') : '', placeholder: String(extra ?? ''),
            parse: (typed) => {
              const xs = typed.split(/[\s,;]+/).filter(Boolean).map(Number);
              return xs.every((x) => Number.isInteger(x) && x > 0) ? { ok: true, value: xs } : { ok: false, message: t('Whole numbers, like 2, 3') };
            },
            commit: (xs) => (xs.length ? this.set(path, xs) : v[key] !== undefined ? this.unset(path) : undefined),
          }).nodes);
        }
        const choices: [string, string][] = kind === 'bool' ? [['true', t('On')], ['false', t('Off')]] : (extra as [string, string][]);
        const now = kind === 'bool' ? String(v[key] !== false && v[key] !== undefined && v[key] !== null) : String(v[key] ?? choices[0][0]);
        return this.row(label, this.seg(choices, now, k => this.set(path, kind === 'bool' ? k === 'true' : k)));
      }));
      this.colours(s);                     // one row for each part that takes a colour (#999)
      if (!isDeviceSelection(s)) {
        const linked = this.ha([...p, 'entity'], v.entity, 'entity');
        linkPiece(ed, p, v, linked, linked.onchange as ((e: Event) => unknown) | null);
        add(t('Home Assistant'), this.row(t('Entity'), linked), ...(v.entity ? techRows(this.techUi(p), v) : []));
      }
      const robot = !(isDeviceSelection(s) && p[2] === 'devices') && robotSection(ed, s);   // #953; a device's is above
      if (robot) this.el.append(inGroup(robot, 'relationships'));
      return true;
    }
    return false;
  }

  // --- inherited and set-here properties (#346): core/inherit.ts has the rules ----------------------------

  private target(path: Path, key: string, s?: Selection): Target | null {
    const info = inherited(this.ed.raw, path, key);
    return info && { path, uid: s?.uid ?? undefined, src: s?.src, info };
  }

  /** What a field of `s` speaks for: the selected things, when they all have the property (the leading one first). */
  private targets(s: Selection, key: string): Target[] {
    const all = this.ed.selected.length > 1 ? [s, ...this.ed.selected.filter((x) => x !== s)] : [s];
    const found = all.map((x) => this.target(x.path, key, x));
    return found.every(Boolean) ? (found as Target[]) : [];
  }

  /** Write `key` on each target (null: take it out, so it is inherited) as one undo step. */
  private write(targets: Target[], key: string, value: unknown | ((t: Target) => unknown)): Refusal | undefined {
    return this.outcome(editCeilings(this.ed, (d) => {
      for (const to of targets) {
        const v = typeof value === 'function' ? (value as (t: Target) => unknown)(to) : value;
        const cls = objectClass(to.path);
        const command = (c: Record<string, unknown>) => { applyCommands(d, [c as EditCommand]); };
        if (cls === 'floor') command({ op: 'floor.set', floor: String(this.ed.raw.floors[to.path[1] as number].id), [key]: v });
        else if ((cls === 'item' || cls === 'lamp') && to.uid) command({ op: `${cls}.set`, id: to.uid, [key]: v });
        else if (cls === 'wall' && Array.isArray(d.get(to.path))) { if (v !== null) command({ op: 'wall.set', wall: to.src, [key]: v }); }
        else {
          const at = [...to.path, ...key.split('.')];
          if (v === null) { if (d.get(at) !== undefined) d.remove(at); }
          else d.set(at, v);
        }
      }
    }));
  }

  private markRow(row: HTMLElement, label: string, key: string, targets: Target[], field: Field | undefined, inputs: Element[], id: string): void {
    mark({
      row, label, key, inputs, raw: this.ed.raw, vals: row.querySelector<HTMLElement>('.vals')!,
      summary: summarize(targets.map((x) => x.info)),
      reset: () => {
        const why = this.write(targets.filter((x) => x.info.set), key, null);
        if (why) {
          field?.error(typeof why === 'string' ? why : why.message);
          field?.input.removeAttribute('aria-invalid');          // what it shows is the file's value
        } else document.getElementById(id)?.focus();
      },
      go: (to) => this.reveal(to),
    });
  }

  /** A number that may be inherited, over one object or several; null when there is nothing to inherit. */
  private inheritNum(label: string, key: string, targets: Target[], o: { unit?: string; id?: string; min?: number; max?: number } = {}): HTMLElement | null {
    if (!targets.length) return null;
    const unit = o.unit ?? 'm', s = summarize(targets.map((x) => x.info));
    const id = o.id ?? fieldIdOf([...targets[0].path, ...key.split('.')]);
    const plain = (v: unknown) => (typeof v === 'number' ? (unit === 'm' ? fmt(v) : String(v)) : typeof v === 'string' ? shownValue(this.ed.raw, key, v) : '');
    const value = s.mixed ? MIXED : s.set === 'none' ? '' : plain(s.value);
    const field = numberField({
      id, label: unit, unit: unit === 'm' || unit === '°' ? unit : undefined, min: o.min ?? (unit === 'm' ? leastSize(key) : undefined), max: o.max, value, placeholder: s.set === 'none' ? plain(s.value) : '',
      commit: (n) => {
        if (n !== null) return s.set === 'all' && !s.mixed && n === s.value ? undefined : this.write(targets, key, n);
        const set = targets.filter((x) => x.info.set);
        return set.length ? this.write(set, key, null) : undefined;
      },
    });
    if (unit !== 'm' && unit !== '°') field.input.dataset.copyUnit = unit;
    const box = h('span', { class: 'unit' }, field.input, h('i', {}, unit === 'm' ? fieldUnit() : t(unit)));
    const row = this.row(label, box, field.nodes[field.nodes.length - 1]!);
    this.markRow(row, label, key, targets, field, [field.input], id);
    return row;
  }

  /** A material that may be inherited. Without targets, the plain field of the first object is not drawn. */
  private inheritMat(label: string, key: string, targets: Target[], none = ''): HTMLElement | null {
    if (!targets.length) return null;
    const s = summarize(targets.map((x) => x.info)), raw = this.ed.raw;
    const own = !s.mixed && s.set !== 'none' && typeof s.value === 'string' ? s.value : '';
    const id = fieldIdOf([...targets[0].path, ...key.split('.')]);
    const els = this.materialInput(own, (m) => {
      if (m) { this.write(targets, key, m); return; }
      const set = targets.filter((x) => x.info.set);
      if (set.length) this.write(set, key, null);
    });
    const input = els[1].querySelector('input')!;
    input.id = id;
    input.placeholder = s.mixed ? t('Mixed') : s.set !== 'none' ? none : typeof s.value === 'string' ? materialName(raw, s.value) : shownValue(raw, key, s.value);
    if (!own) {
      const colour = !s.mixed && typeof s.value === 'string' ? swatchColor(this.ed, s.value) : 'transparent';
      els[0].style.background = colour;
      const picker = els.find((e) => e.getAttribute('type') === 'color') as HTMLInputElement;
      picker.value = colour.startsWith('#') && colour.length === 7 ? colour : '#ffffff';
      inheritedCopy(input, picker, !s.mixed && typeof s.value === 'string' ? s.value : '', colour);
    }
    const row = this.row(label, ...els);
    this.markRow(row, label, key, targets, undefined, [input], id);
    return row;
  }

  /** Width, depth and height: one property, three fields. */
  private inheritSize(targets: Target[]): HTMLElement | null {
    if (!targets.length) return null;
    const lists = targets.map((x) => (Array.isArray(x.info.value) ? x.info.value : []));
    const s = summarize(targets.map((x) => x.info));
    const fields: Field[] = [], nodes: Node[] = [];
    for (let i = 0; i < Math.min(3, lists[0].length); i++) {
      const at = [...targets[0].path, 'size', i];
      const same = lists.every((l) => l[i] === lists[0][i]);
      const value = !same ? MIXED : s.set === 'none' ? '' : fmt(lists[0][i]);
      const part = ['w', 'd', 'h'][i];
      const field = numberField({
        min: leastSize(i, 'size'),
        id: fieldIdOf(at), label: part, unit: 'm', value, placeholder: s.set === 'none' ? fmt(lists[0][i]) : '', required: s.set !== 'none',
        commit: (n) => {
          if (n === null || (s.set === 'all' && same && n === lists[0][i])) return;
          return this.write(targets, 'size', (to: Target) => (to.info.value as number[]).map((x, k) => (k === i ? n : x)));
        },
      });
      fields.push(field);
      nodes.push(h('span', { class: 'unit' }, field.input, h('i', {}, part)), field.nodes[field.nodes.length - 1]!);
    }
    const row = this.row(t('W × D × H'), ...nodes);
    this.markRow(row, t('Size'), 'size', targets, fields[0], fields.map((f) => f.input), fields[0].input.id);
    return row;
  }

  /** To where an inherited value is set: the floor's sizes, in the House tab, or the house's usual ones, in House settings. */
  private reveal(to: Fallback): void {
    if (to.from === 'floor') {
      this.actions.floor?.(to.floor!);
      this.ed.select(null);
      this.setTab('house');
    } else openHouseSettings('usual-sizes');
    const field = document.getElementById(to.from === 'floor' ? fieldIdOf(['floors', to.floor!, to.key!]) : `hs-default-${to.key}`);
    for (let d = field?.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'center' });
  }

  /** #93: flip the selected door's hinge or its swing (one undo step each). */
  private flipRow(form?: string): HTMLElement {
    const one = (text: string, what: 'hinge' | 'swing', title: string) => {
      const b = btn(text, () => { flipDoor(this.ed, what); });
      b.type = 'button';
      b.dataset.flip = what;
      b.title = title;
      return b;
    };
    if (form && form !== 'double' && form !== 'folding') return this.row(t('Flip'), one(t('Slide direction'), 'hinge', t('Slide the door the other way (X)')),
      ...(form === 'pocket' ? [] : [one(t('Side|door'), 'swing', t('Move the sliding leaf to the other side of the wall ({keys})', { keys: written('Shift+X') }))]));
    const swing = one(t('Swing'), 'swing', t('Open the door to the other side of the wall ({keys})', { keys: written('Shift+X') }));
    if (form === 'double') return this.row(t('Flip'), swing);
    return this.row(t('Flip'), one(t('Hinge'), 'hinge', t('Hang the door on the other end of its gap (X)')), swing);
  }

  /** A window's blind, curtain or shutter (#479). Every change is one step. */
  private covering(p: Path, v: any, add: (title: string, ...rows: (HTMLElement | null | false)[]) => void): void {
    if (v.shape && v.shape !== 'rect') { add(t('Covering'), h('small', {}, t('A shaped window takes no covering.'))); return; }
    const c = v.covering && typeof v.covering === 'object' ? v.covering : null, path = [...p, 'covering'];
    const types: [string, string][] = [['', t('None|covering')], ['venetian', t('Venetian blind')], ['roller', t('Roller blind')], ['curtain', t('Curtains')],
      ['shutter', t('Roller shutter')], ['pleated', t('Pleated blind')]];
    const type = h('select', { 'data-covering': 'type' }, ...types.map(([k, label]) => h('option', { value: k }, label))) as HTMLSelectElement;
    type.value = String(c?.type ?? '');
    type.onchange = () => {
      const k = type.value;
      if (!k) this.unset(path);
      else if (!c) this.set(path, { type: k });
      else if (k === 'curtain' && c.side === 'out') this.outcome(this.ed.edit((d) => { d.remove([...path, 'side']); d.set([...path, 'type'], k); }));
      else this.set([...path, 'type'], k);
    };
    const side = c?.side ?? (c?.type === 'shutter' ? 'out' : 'in');
    add(t('Covering'),
      this.row(t('Type|covering'), type),
      c && c.type !== 'curtain' && this.row(t('Side|covering'), this.seg([['in', t('Indoors')], ['out', t('Outdoors')]], side, (k) => this.set([...path, 'side'], k))),
      c && this.row(t('Material|covering'), ...this.mat([...path, 'material'], c.material, '', COVERING_COLOURS[c.type as keyof typeof COVERING_COLOURS])),
      c && inGroup(this.row(t('Cover entity'), this.ha([...path, 'entity'], c.entity, 'entity', 'cover')), 'ha'));
  }

  private row(label: string, ...controls: (Node | string)[]): HTMLElement {
    const vals = h('div', { class: 'vals' }, ...controls);
    const inputs = vals.querySelectorAll('input, select, textarea');
    if (!inputs.length) return h('div', { class: 'f' }, h('span', {}, label), vals);
    inputs.forEach((input, i) => {
      if (!input.id) input.id = `inspector-field-${++this.fieldId}`;
      if (inputs.length > 1) {
        const part = input.getAttribute('aria-label') || (input.getAttribute('type') === 'color' ? t('colour') : i + 1);
        input.setAttribute('aria-label', `${label} ${part}`);
      } else if (input.closest('.unit')) input.removeAttribute('aria-label');
    });
    vals.append(...vals.querySelectorAll(':scope > .ctl-error'));   // messages last: they never split a pair
    return h('div', { class: 'f' }, h('label', { for: inputs[0].id }, label), vals);
  }

  /** A number with its unit (controls.ts); empty removes the key (the default applies again), except where the
   *  number has a place in a list or the entry needs it. */
  private num(path: Path, value: unknown, unit: string, placeholder = ''): DocumentFragment {
    const last = path[path.length - 1];
    const shown = typeof value === 'number' ? (unit === '°' ? String(value) : fmt(value)) : value == null ? '' : String(value);
    const rule: NumberRule = unit === '°' ? { unit } : COUNTS.has(unit) ? {} : { unit: 'm' };
    // a coordinate or a distance along something may well be over 50 m
    if (unit === 'x' || unit === 'y' || unit === 'm along' || last === 'offset') rule.ambiguousAbove = 1000;
    if (unit !== '°' && !COUNTS.has(unit)) rule.min = leastSize(last, path[path.length - 2]);
    const field = numberField({
      ...rule, id: fieldIdOf(path), label: unit, value: shown, placeholder,
      required: typeof last === 'number' || last === 'offset' || last === 'at',
      commit: (n) => {
        if (n === null) return value === undefined ? undefined : this.unset(path);
        if (n !== value) return this.set(path, n);
      },
    });
    const box = h('span', { class: 'unit' }, field.input, h('i', {}, unit === 'm' ? fieldUnit() : t(unit)));
    const out = document.createDocumentFragment();
    out.append(box, field.nodes[field.nodes.length - 1]!);       // the message goes outside the box
    return out;
  }

  /** How high an inner wall goes (#888); empty: all the way up to the ceiling. */
  private wallHeightRow(s: Selection, height: unknown): HTMLElement {
    const now = typeof height === 'number' ? height : null;
    const field = numberField({
      unit: 'm', id: 'wall-height', label: t('Height'), value: now === null ? '' : fmt(now), placeholder: t('Full height'),
      commit: (n) => (n === now ? undefined : editRefusal(this.ed, this.ed.edit((d) => { applyCommands(d, [{ op: 'wall.set', wall: s.src!, height: n }]); }))),
    });
    field.input.title = t('How high the wall goes. Empty: all the way up to the ceiling.');
    return this.row(t('Height'), h('span', { class: 'unit' }, field.input, h('i', {}, fieldUnit())), field.nodes[field.nodes.length - 1]!);
  }

  /** How far a wall curves off the straight line between its ends (#543); empty or 0: straight. */
  private curveRow(s: Selection, arc: WallArc | null): HTMLElement {
    const field = numberField({
      unit: 'm', id: 'wall-curve', label: t('Curve'), value: arc ? fmt(arc.bulge) : '', placeholder: '0',
      commit: (n) => ((n || null) === (arc?.bulge ?? null) ? undefined : editRefusal(this.ed, this.ed.edit((d) => { applyCommands(d, [{ op: 'wall.set', wall: s.src!, bulge: n || null }]); }))),
    });
    field.input.title = t('How far the wall\'s middle stands off the straight line between its ends. Below zero: to the other side.');
    return this.row(t('Curve'), h('span', { class: 'unit' }, field.input, h('i', {}, fieldUnit())), ...(arc ? [h('span', { class: 'ro' }, t('radius {r}', { r: showLength(arc.radius) }))] : []), field.nodes[field.nodes.length - 1]!);
  }

  /** A roof of its own over a curved outer wall that no roof follows yet (#546). */
  private bayRoofRow(s: Selection): HTMLElement | null {
    const cmd = bayRoofCommand(this.ed, s.src!);
    if (!cmd) return null;
    const b = h('button', { type: 'button', 'data-act': 'bay-roof' }, t('+ Roof over it')) as HTMLButtonElement;
    b.onclick = () => this.ed.edit((d) => { applyCommands(d, [cmd]); });
    return this.row(t('Roof'), b);
  }

  private text(path: Path, value: unknown, placeholder: string): HTMLInputElement {
    const t = h('input', { type: 'text', id: fieldIdOf(path), value: value == null ? '' : String(value), placeholder }) as HTMLInputElement;
    t.onchange = () => { const x = t.value.trim(); if (x) this.set(path, x); else if (value !== undefined) this.unset(path); };
    return t;
  }

  /** A Home Assistant field: the entity or area picker (task #31, ha-picker.ts) on a text input. */
  private ha(path: Path, value: unknown, kind: 'area' | 'entity', domain?: string): HTMLInputElement {
    const input = this.text(path, value, kind === 'area' ? t('area id') : (domain ?? t('domain')) + '.…');
    input.dataset.ha = kind;
    if (domain) input.dataset.domain = domain;
    input.classList.add('ha-field');
    if (historyOwns(this.ed, path)) {       // the history decides the link (#430)
      input.readOnly = true;
      input.title = t('This place keeps a history. Change the device under Installation history.');
      return input;
    }
    // Mounted on first focus: the list is fetched from Home Assistant only when someone wants it.
    input.addEventListener('focus', () => { if (mountHaField(input, () => this.ed.raw, path)) input.dispatchEvent(new FocusEvent('focus')); }, { once: true });
    return input;
  }

  private techUi(path: Path): TechUi {
    return { ed: this.ed, path, row: (l, ...c) => this.row(l, ...c), ha: (at, value, domain) => this.ha(at, value, 'entity', domain),
      set: (at, value) => void this.set(at, value), unset: (at) => void this.unset(at) };
  }

  private mat(path: Path, value: unknown, placeholder = '', inherited = placeholder): HTMLElement[] {
    const els = this.materialInput(typeof value === 'string' ? value : '', m => { if (m) this.set(path, m); else if (value !== undefined) this.unset(path); });
    els[1].querySelector('input')!.placeholder = placeholder;
    if (typeof value !== 'string' || !value) {
      const colour = swatchColor(this.ed, inherited);
      els[0].style.background = colour;
      (els[2] as HTMLInputElement).value = colour === 'transparent' ? '#ffffff' : colour;
      inheritedCopy(els[1].querySelector('input')!, els[2] as HTMLInputElement, inherited, colour);
    }
    return els;
  }

  private colourUi(): ColourUi {
    return { ed: this.ed, row: (l, ...c) => this.row(l, ...c), material: this.pieceUi(() => {}).material, refused: (ok) => this.outcome(ok), again: () => this.render() };
  }
  private colours(s: Selection): void {
    const sec = colourSection(this.colourUi(), [s]);
    if (sec) this.el.append(sec);
  }

  /** #797: the row and field builders a balcony's or canopy's sections use (panel-pieces.ts). */
  private pieceUi(add: PieceUi['add']): PieceUi {
    return { ed: this.ed, add, row: (l, ...c) => this.row(l, ...c), seg: (...a) => this.seg(...a),
      material: (value, placeholder, onSet) => {
        const els = this.materialInput(value, (m) => { if ((m || null) !== (value || null)) return onSet(m || null); });
        const input = els[1].querySelector('input')!;
        input.placeholder = placeholder;
        if (!value) {               // what it is without one of its own, as mat() shows it
          const colour = swatchColor(this.ed, placeholder);
          els[0].style.background = colour;
          (els[2] as HTMLInputElement).value = colour === 'transparent' ? '#ffffff' : colour;
          inheritedCopy(input, els[2] as HTMLInputElement, placeholder, colour);
        }
        return els;
      } };
  }

  private seg(options: [string, string][], current: string, pick: (k: string) => void): HTMLElement {
    const el = h('span', { class: 'seg', role: 'group' });
    for (const [k, label] of options) {
      const b = btn(label, () => { if (k !== current) pick(k); });
      b.classList.toggle('on', k === current);
      b.setAttribute('aria-pressed', String(k === current));
      el.append(b);
    }
    return el;
  }

  private fields(parent: HTMLElement, path: Path, obj: Record<string, unknown>, sel?: Selection): void {
    for (const [k, v] of Object.entries(obj)) {
      if (sel?.kind === 'wall' && k === 'openings') continue;
      this.field(parent, [...path, k], k, v);
    }
  }

  /** Remove a key (the default applies again). */
  private unset(path: Path): Refusal | undefined {
    const item = this.viaItemSet(path, null);
    return item ? item.why : this.outcome(this.ed.edit((d) => d.remove(path)));
  }

  /** Why an edit was refused, if it was; a save waiting on it must not go ahead. */
  private outcome(ok: boolean): Refusal | undefined {
    if (!ok) this.rejected = true;
    return editRefusal(this.ed, ok);
  }

  /** A key of the selected furniture or garden item (a whole key, or one number of `at` / `size`) is written by
   *  `item.set` (#118), like the CLI does. Returns null for anything else (walls, rooms, devices, features ...). */
  private viaItemSet(path: Path, value: unknown): { why?: Refusal } | null {
    const s = this.ed.selection, base = s?.path;
    if (!s || s.kind !== 'item' || !s.uid || !base || isDeviceSelection(s) || isFeaturePath(base)) return null;
    const outdoor = base[0] === 'site' && base[1] === 'outdoor';
    if (!outdoor && !(base[0] === 'floors' && base[2] === 'furniture')) return null;
    if (path.length <= base.length || path.length > base.length + 2 || !base.every((k, i) => path[i] === k)) return null;
    const key = String(path[base.length]);
    if (!(ITEM_SET_FIELDS as readonly string[]).includes(key)) return null;
    let next: unknown = value;
    if (path.length === base.length + 2) {
      const current = this.ed.doc!.get([...base, key]);
      if (!Array.isArray(current) || value === null) return null;
      next = [...current];
      (next as unknown[])[Number(path[path.length - 1])] = value;
    }
    const fields: Record<string, unknown> = { [key]: next };
    if (next === null && key === 'entity') fields.drop_refs = true;
    let id = s.uid;
    const ok = this.ed.edit(d => { id = String(applyCommands(d, [{ op: 'item.set', id: s.uid!, ...fields } as EditCommand])[0]?.id ?? id); });
    const why = this.outcome(ok);
    if (ok && id !== s.uid) this.ed.select(this.ed.selectionFrom({ uid: id }));
    return { why };
  }

  private set(path: Path, value: unknown): Refusal | undefined {
    const item = this.viaItemSet(path, value);
    if (item) return item.why;
    // a floor's own settings (and its sloped ceiling's knee) go through floor.set: one validated path
    const fl = path[0] === 'floors' && typeof path[1] === 'number' ? this.ed.raw?.floors?.[path[1]] : undefined;
    if (fl && ((path.length === 3 && typeof path[2] === 'string' && path[2] in FLOOR_FIELDS) || (path.length === 4 && path[2] === 'ceiling' && path[3] === 'knee' && typeof fl.ceiling === 'object'))) {
      const fields = path.length === 3 ? { [path[2]]: value } : { ceiling: { ...fl.ceiling, knee: value } };
      return this.outcome(editCeilings(this.ed, (d) => { applyCommands(d, [{ op: 'floor.set', floor: String(fl.id), ...fields } as EditCommand]); }));
    }
    return this.outcome(editCeilings(this.ed, (d) => d.set(path, value)));
  }

  /** The "Add setting" menu of a floor: the settings it does not have yet, each added with a sensible value. */
  private addSetting(parent: HTMLElement, fi: number): void {
    const f = this.ed.raw?.floors?.[fi] ?? {};
    const OPTIONS: [string, string, () => unknown][] = [
      ['facade', t('Façade (outer skin)'), () => 'brick'],
      ['facade_from', t('Plinth start (façade from a height)'), () => 1],
      ['ceiling', t('Sloped ceiling (knee wall)'), () => ({ knee: 1 })],
    ];
    const open = OPTIONS.filter(([k]) => f[k] === undefined);
    if (!open.length) return;
    const sel = h('select', { 'aria-label': t('Add setting'), 'data-add-setting': '' }) as HTMLSelectElement;
    sel.append(h('option', { value: '' }, t('Add setting…')));
    for (const [k, label] of open) sel.append(h('option', { value: k }, label));
    sel.onchange = () => {
      const o = open.find(([k]) => k === sel.value);
      if (o) this.set(['floors', fi, o[0]], o[2]());
      sel.value = '';
    };
    parent.append(h('div', { class: 'row' }, h('label', {}, t('Add')), (() => { const v = h('div', { class: 'vals' }); v.append(sel); return v; })()));
  }

  private field(parent: HTMLElement, path: Path, key: string, v: unknown): void {
    const row = h('div', { class: 'row' });
    const label = h('label', { title: path.join('.') }, key === 'area' && path.at(-3) === 'rooms' ? t('HA area ID') : key);
    const vals = h('div', { class: 'vals' });
    row.append(label, vals);
    const inFinish = path[path.length - 2] === 'finish';
    if (typeof v === 'number') {
      const positive = key === 'height' && path[0] === 'floors' && path.length === 3;
      vals.append(...this.fileNumber(path, label.textContent!, v, (x) => this.set(path, x), positive));
    } else if (typeof v === 'boolean') {
      const c = h('input', { type: 'checkbox' }) as HTMLInputElement;
      c.checked = v;
      c.onchange = () => this.set(path, c.checked);
      vals.append(c);
    } else if (Array.isArray(v) && v.every((x) => typeof x === 'number')) {
      let cur = [...v];
      cur.forEach((x, i) => vals.append(...this.fileNumber([...path, i], key, x, (n) => {
        const next = cur.map((was, k) => (k === i ? n : was));
        const why = this.set(path, next);
        if (!why) cur = next;
        return why;
      })));
    } else if (Array.isArray(v) && v.every((x) => Array.isArray(x) && x.every((y) => typeof y === 'number'))) {
      const fs = h('fieldset');
      fs.append(h('legend', {}, key));
      (v as number[][]).forEach((p, i) => {
        const r = h('div', { class: 'vals' });
        p.forEach((x, j) => r.append(...this.fileNumber([...path, i, j], `${key} ${i + 1}.${j + 1}`, x, n => this.set([...path, i, j], n))));
        r.append(...r.querySelectorAll(':scope > .ctl-error'));
        fs.append(r);
      });
      parent.append(fs);
      return;
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const fs = h('fieldset');
      fs.append(h('legend', {}, key));
      this.fields(fs, path, v as Record<string, unknown>);
      parent.append(fs);
      return;
    } else if (typeof v === 'string' && (MATERIAL_KEYS.has(key) || inFinish)) {
      vals.append(...this.materialInput(v, (m) => this.set(path, m)));
    } else if (typeof v === 'string' || v === null || v === undefined) {
      const t = h('input', { type: 'text', value: v == null ? '' : String(v), placeholder: v === null ? 'null' : '' }) as HTMLInputElement;
      t.onchange = () => this.set(path, TEXT_KEYS.has(key) ? t.value : parseScalar(t.value));
      mountHaField(t, () => this.ed.doc?.raw(), path);
      vals.append(t);
    } else {
      const t = h('input', { type: 'text', value: YAML.stringify(v, { collectionStyle: 'flow' }).trim() }) as HTMLInputElement;
      t.onchange = () => { try { this.set(path, YAML.parse(t.value)); } catch (e) { this.reject((e as Error).message); } };
      vals.append(t);
    }
    const inputs = vals.querySelectorAll('input');
    inputs.forEach((input, i) => {
      if (!input.id) input.id = `inspector-field-${++this.fieldId}`;
      if (!i) label.setAttribute('for', input.id);
      if (inputs.length > 1) {
        const part = input.type === 'color' ? 'colour' : input.classList.contains('num') ? String(i + 1) : 'material';
        input.setAttribute('aria-label', `${label.textContent} ${part}`);
      }
    });
    const x = btn('×', () => this.ed.edit((d) => d.remove(path)));
    x.title = t('Remove {key}', { key });
    x.style.padding = '1px 6px';
    vals.append(x, ...vals.querySelectorAll(':scope > .ctl-error'));
    parent.append(row);
  }

  /** A number under Advanced: the file's own key, so it is never emptied here (× removes the key). */
  private fileNumber(path: Path, label: string, v: number, set: (n: number) => Refusal | undefined, positive = false): HTMLElement[] {
    const key = String([...path].reverse().find((k) => typeof k === 'string'));
    const unit = METRE_KEYS.has(key) ? 'm' : key === 'rot' || key === 'pitch' ? '°' : undefined;
    const field = numberField({
      unit, id: `adv-${path.join('-')}`, label, value: v, required: true, ambiguousAbove: 1000, min: positive ? 0.001 : undefined,
      commit: (n) => (n === v ? undefined : set(n!)),
    });
    field.input.classList.add('num');
    const error = field.nodes[field.nodes.length - 1]!;
    return [unit ? h('span', { class: 'unit' }, field.input, h('i', {}, unit === 'm' ? fieldUnit() : unit)) : field.input, error];
  }

  materialInput(value: string, set: (m: string) => void): HTMLElement[] {
    const sw = h('span', { class: 'swatch' });
    sw.style.background = swatchColor(this.ed, value);
    const field = materialField(this.ed, { id: `inspector-field-${++this.fieldId}`, label: t('Material'), value, size: 10, commit: set });
    field.input.removeAttribute('aria-label');     // the row names it
    const [menu, error] = field.nodes;
    const c = h('input', { type: 'color', title: t('A colour') }) as HTMLInputElement;
    const col = swatchColor(this.ed, value);
    if (/^#[0-9a-f]{6}$/i.test(col)) c.value = col;
    c.onchange = () => set(c.value);
    if (!/^#[0-9a-f]{6}$/i.test(col)) c.dataset.copyNone = '';
    const paint = this.ed.raw?.materials?.[value]?.paint;
    if (!paint) return [sw, menu!, c, error!];
    const label = h('small', { class: 'paint-ref', 'data-paint': value }, `${paint.name ?? value} (${paint.vendor} ${paint.code})`);
    return [sw, menu!, c, label, error!];
  }

  private addKey(parent: HTMLElement, path: Path): void {
    const row = h('div', { class: 'row' });
    const k = h('input', { type: 'text', placeholder: t('key') }) as HTMLInputElement;
    const v = h('input', { type: 'text', placeholder: t('value (YAML)') }) as HTMLInputElement;
    const go = () => {
      if (!k.value.trim()) return;
      try { this.set([...path, k.value.trim()], YAML.parse(v.value)); } catch (e) { this.reject((e as Error).message); }
    };
    v.onchange = go;
    const vals = h('div', { class: 'vals' });
    vals.append(v);
    row.append(k, vals);
    const fs = h('fieldset');
    fs.append(h('legend', {}, t('add a key')), row);
    parent.append(fs);
  }

  /** The roof level with nothing selected: its roofs. */
  private renderRoofLevel(): void {
    const ed = this.ed, house = docHouse(ed);
    this.el.append(houseHead(ed));
    if (ed.error) this.el.append(buildError(ed));
    this.el.append(h('div', { class: 'sub' }, t('Roof')));
    if (!house) return;
    const list = h('section', { class: 'room-list', 'aria-label': t('Roofs') });
    list.append(h('h4', {}, t('Roofs') + ' · ' + house.site.roofs.length));
    if (!house.site.roofs.length) list.append(h('div', { class: 'sub' }, t('Use the Roof tool{key} to add a roof.', { key: inBrackets('tool:roof') })));
    // with detached buildings, the ones of the building the level was opened from come first (#598)
    for (const { name, roofs } of roofsByBuilding(house, ed.vp.roofBuilding)) {
      if (name) list.append(h('h5', {}, name));
      for (const i of roofs) {
        const roof = house.site.roofs[i];
        const b = btn('', () => ed.select(ed.selectionFrom({ src: roofRef(house, i) })));
        b.append(h('span', {}, roof.name), h('span', {}, t(roof.type)));
        list.append(b);
      }
    }
    this.el.append(list);
    // a house opens at this level (#744), so the houses on the plot are here as on the whole plot, and not on a floor (#746, #748, #868)
    if (this.tab === 'house') this.el.append(housesSection(ed) ?? '', tryoutSection(ed) ?? '');
  }

  private renderHouse(): void {
    const ed = this.ed;
    if (ed.vp.site) { siteOverview(this.el, ed); return void this.el.append(...houseWork(ed, this.el)); }
    if (ed.vp.roof) { this.renderRoofLevel(); return void this.el.append(...houseWork(ed, this.el, ed.vp.roofBuilding ?? null)); }
    const fi = ed.floorIndex;
    const f = ed.raw?.floors?.[fi];
    this.el.append(houseHead(ed));                       // its name, and House settings… (#868)
    if (ed.error) this.el.append(buildError(ed));
    const work = houseWork(ed, this.el, typeof f?.building === 'string' ? f.building : null);      // alternatives, measuring session, wishes … (#757, #688)
    if (!f) return void this.el.append(attention(ed, null), ...work);
    this.el.append(h('div', { class: 'sub' }, String(f.name ?? f.id)), attention(ed, String(f.id)));
    const rooms = Array.isArray(f.rooms) ? f.rooms : [];
    const list = h('section', { class: 'room-list', 'aria-label': t('Rooms') });
    list.append(h('h4', {}, t('Rooms · ') + rooms.length));
    if (!rooms.length) list.append(h('div', { class: 'sub' }, t('Use Rooms{key} to draw the first room.', { key: inBrackets('tool:rooms') })));
    const built = docHouse(ed)?.floors.find((x) => x.id === String(f.id));      // the number on the plan and in the schedule (#626)
    for (const [i, raw] of rooms.entries()) {
      const room = roomSummary(raw, built, built?.rooms.find((r) => r.src === `${f.id ?? 'floor' + fi}.rooms[${i}]`));
      const src = String(f.id ?? 'floor' + fi) + '.rooms[' + i + ']';
      const b = btn('', () => ed.select(ed.selectionFrom({ src })));
      b.title = room.error ?? room.key;
      b.append(h('span', {}, room.name), h('span', { class: room.error ? 'err' : '' }, room.measured));
      list.append(b);
    }
    this.el.append(list, this.thisFloor(fi, f), ...work);
  }

  /** One fold for what is set for the floor on show (#868): its ceiling and level first. */
  private thisFloor(fi: number, f: any): HTMLElement {
    const { ed } = this, level = t('Level|floor'), at = ['floors', fi, 'z'];
    const box = collapsible(h('details', { class: 'house-more this-floor', 'data-house-more': 'this-floor' }) as HTMLDetailsElement, 'house:this-floor');
    const size = (k: string) => { const to = this.target(['floors', fi], k); return to ? this.inheritNum(SIZE_LABELS[k] ?? k, k, [to])! : ''; };
    box.append(h('summary', {}, t('This floor')), size('height'),
      this.row(level, ...(typeof f.z === 'number' ? this.fileNumber(at, level, f.z, (x) => this.set(at, x), false) : [this.num(at, f.z, 'm')])));
    const others = FLOOR_SIZES.filter((k) => k !== 'height');
    const sizes = collapsible(h('details', { class: 'house-more', 'data-house-more': 'floor-sizes' }) as HTMLDetailsElement, 'house:floor-sizes',
      others.some((k) => f[k] !== undefined));                 // open when the floor writes one
    sizes.append(h('summary', {}, t('Sizes on this floor')), ...others.map(size));
    const own = collapsible(h('details', { class: 'house-more', 'data-house-more': 'floor' }) as HTMLDetailsElement, 'house:floor');
    own.append(h('summary', {}, t('Settings for this floor')));
    const fs = h('fieldset');
    fs.append(h('legend', {}, t('floor')));
    for (const [k, v] of Object.entries(f)) {
      if ((FLOOR_SIZES as readonly string[]).includes(k) || k === 'corner_boards' || k === 'z') continue;
      if (v === null || typeof v !== 'object') this.field(fs, ['floors', fi, k], k, v);
      else if (k === 'ceiling' && !Array.isArray(v)) this.field(fs, ['floors', fi, k, 'knee'], 'ceiling knee', (v as any).knee);
    }
    this.addSetting(fs, fi);
    own.append(fs);
    // move and delete (#754), worked out only while they are seen: they try the command on a copy
    let buttons = false;
    const showButtons = () => { if (box.open && own.open && !buttons) { buttons = true; own.append(floorButtons(ed, () => this.render())); } };
    for (const d of [box, own]) d.addEventListener('toggle', showButtons);
    showButtons();
    box.append(sizes, cornerBlock(this.pieceUi(() => {}), fi) ?? '',      // #885
      own, infoSection(ed, ['floors', fi], f, null),
      buildupSection(ed, fi) ?? '',                        // the floor's build-up layers (#37)
      floorAlignSection(ed) ?? '',                         // the outer walls against the floor above and below (#774)
      floorAboveSection(ed, f) ?? '',                      // empty, the same outer walls, a copy (#630)
      floorSources(ed, fi) ?? '');
    return box;
  }

  /** "Replace with…" (#724): replace-item.ts. */
  private replaceButton(): HTMLElement {
    const b = btn(t('Replace with…'), () => startReplace(this.ed));
    b.dataset.act = 'replace-item';
    return b;
  }

  /** The Furniture tab: the picture library (library.ts). */
  private renderLibrary(): void {
    piecesOf(this.ed);
    const banner = replaceBanner(this.ed);                 // the piece chosen replaces the selected (#724)
    const library = furnitureLibrary((type, extra, piece) => { if (!replaceWith(this.ed, type, extra, piece)) this.actions.place(type, extra, piece); }, this.ed.raw, !!banner, this.ed.vp.site);
    if (banner) {
      library.prepend(banner);
      library.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement && e.target.value) && replaceEscape(this.ed)) { e.preventDefault(); e.stopPropagation(); } });
    }
    else if (selectedRoom(this.ed) && aiReady()) library.prepend(furnishButton(this.ed));       // #419: a room is selected
    this.el.append(library);
  }
}

/** The floor and the room at `path` as the house has them now: a room by a curved wall follows its arc (#626). */
function builtRoom(ed: Editor, path: Path): [Floor | undefined, Room | undefined] {
  const id = String(ed.raw?.floors?.[Number(path[1])]?.id), floor = docHouse(ed)?.floors.find((x) => x.id === id);
  return [floor, floor?.rooms.find((r) => r.src === `${id}.rooms[${path[3]}]`)];
}

function parseScalar(s: string): unknown {
  if (s === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === 'true' || s === 'false') return s === 'true';
  return s;
}

/** A material field that shows what it inherits copies that (#335). */
function inheritedCopy(input: HTMLInputElement, picker: HTMLInputElement, value: string, colour: string): void {
  input.dataset.copyValue = value;
  input.dataset.copyShown = input.value || input.placeholder;
  if (/^#[0-9a-f]{6}$/i.test(colour)) delete picker.dataset.copyNone;
  else picker.dataset.copyNone = '';
}

/** A Properties field's id: the same after a re-render, so it keeps the focus (#207). */
const fieldIdOf = (path: Path): string => `prop-${path.join('-')}`;

/** Enter in a field takes what is typed, Escape puts back what was there. `through`: an Escape with nothing to put back is
 *  left to what is round the field (a window closes). */
export function fieldKeys(root: HTMLElement, through = false): void {
  let before = '';
  root.addEventListener('focusin', e => {
    if (e.target instanceof HTMLInputElement) before = e.target.value;
  });
  root.addEventListener('keydown', e => {
    const input = e.target;
    if (e.defaultPrevented || e.isComposing || !(input instanceof HTMLInputElement) ||
        !['text', 'number'].includes(input.type) || !input.onchange) return;
    if (e.key !== 'Escape' && e.key !== 'Enter') return;
    if (through && e.key === 'Escape' && input.value === before) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') input.value = before;
    input.blur();
  });
}

export function h(tag: string, attrs: Record<string, string> = {}, ...kids: (string | Node)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}

function iconBtn(name: string, text: string, fn: () => void): HTMLButtonElement {
  const b = btn('', fn);
  b.classList.add('icon-btn');
  b.append(icon(name), text);
  return b;
}

function btn(text: string, fn: () => void): HTMLButtonElement {
  const b = h('button', {}, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
}

/** Why the house did not build: in the editor's words, as the status line says it (#863), the reader's own under it. */
function buildError(ed: Editor): HTMLElement {
  const said = ed.unread ? t('A file the house uses is missing: {file}', { file: ed.unread }) : houseProblem(ed.source?.label || ed.source?.name || '', ed.error!).text[0]!;
  return h('div', { class: 'err', 'data-build': '' }, said, h('small', {}, ed.error!));
}
