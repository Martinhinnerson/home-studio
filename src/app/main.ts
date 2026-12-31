import { dragEscape } from './drag-escape.ts';
import { wallShape } from './snap.ts';
import { canWalk, openWalkLink } from './walk-link-open.ts';
import { askCareful, askYes } from './ask-dialog.ts';
import { mountUnits } from './units-setting.ts';      // first: labels and fields are made in the chosen units (#474)
import { fetchFeatures, inHomeAssistant } from './hosted.ts';
import { serverHandle, servedDraft, servedName } from './server-house.ts';
import { displayUnits, showArea, showLength, saidIn } from '../core/display-units.ts';
import { showChanges } from './changes.ts';
import { roomInside } from '../geom/room-inside.ts';
import './theme.ts';
import { onCanvasChange } from './canvas-theme.ts';
import { AutoDims } from './plan-autodims.ts';
import { OtherFloors } from './other-floor.ts';
import { SectionLines, sectionLines } from './section-line.ts';
import { HiddenLayer, hiddenLayer } from './hidden-layer.ts';
import { PlanRobots } from './plan-robots.ts';
import { escapeFind, initFind, useCommands } from './find.ts';
import { showUses } from './materials-library.ts';
import { commandList } from './command-list.ts';
import { elements, showOne } from './find-select.ts';
import { identify, LookHistory, resolve } from './look-history.ts';
import { refOf } from './selection-set.ts';
import { elementRef } from './collection-data.ts';
import { audioLayer } from '../export/audio-plan.ts';
import { AudioView } from './audio-overlay.ts';
import { planWords } from './panel-audio.ts';
import type { Floor } from '../core/spec.ts';
import { showAssets } from './assets-panel.ts';
import { countedItems } from '../core/quantities.ts';
import { isDeviceSelection } from './tool-devices.ts';
import { deletePoints, electricalMarkup, isPointSelection } from './electrical-view.ts';
import { placeGuideView } from './place-guide-panel.ts';
// home-studio's editor in the browser: the toolbar, the viewport, the panel and the keys.

import { planDrawing } from './plan.ts';
import { itemTint } from './paint-shown.ts';
import { RoomTags, type RoomTag } from './room-tags.ts';
import { flowString } from '../core/document.ts';
import { siteBounds, sitePlanSvg } from './plan-site.ts';
import { SiteNames } from './site-names.ts';
import { mountStudies, studiesOf } from './studies.ts';
import { heightAbove } from './plan-terrain.ts';
import { makeSiteTools } from './tool-site.ts';
import { toolSwitch } from './tool-switch.ts';
import { ParcelTool } from './tool-parcel.ts';
import { parcelView } from './parcel-view.ts';
import { PlantingTool } from './tool-planting.ts';
import { BuildingTool } from './tool-building.ts';
import { makeTerrainTool } from './tool-terrain.ts';
import { RetainingTool } from './tool-retaining.ts';
import { PLAN_LAYERS, planScene, type PlanLayer } from './plan-pick.ts';
import { alongWall, lengthLabel, scaleBar, wallDims } from './plan-dims.ts';
import { typeLength } from './type-length.ts';
import { wallLengthSpan, wallPieceSpan, type SpanOr } from './type-length-logic.ts';
import { floorWalls } from './edits.ts';
import { solarPick } from './solar-pick.ts';
import { deletionDraft, deviceDeletion, partDeletion, wallRooms } from './removal.ts';
import { linkAgain, showDimensions } from './tool-dimension.ts';
import { sizeLabels } from './size-labels.ts';
import { guideLayer } from './guide-layer.ts';
import { polyline } from './overlay.ts';
import { PlaceTool } from './place.ts';
import { WallEditTool } from './tool-wall-edit.ts';
import { MirrorLineTool } from './tool-mirror.ts';
import { RoomSplitTool } from './tool-room-split.ts';
import { deleteWithRooms, mergeWith } from './room-ask.ts';
import { DRAG_TYPE, startMyFurniture } from './library.ts';
import { ownModels } from './own-model-ui.ts';
import { emptyDragSelects, setEmptyDragSelects } from './square-select.ts';
import { mountReplace, replaceEscape, replaceWithFile } from './replace-item.ts';
import { CATALOGUE } from './catalogue.ts';
import { spacingLabel } from './grid.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { Editor, type Selection } from './editor.ts';
import { perf, stage } from './perf.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { flipDoor, selectedDoor } from './door-flip.ts';
import { removeAt } from './edits.ts';
import * as files from './files.ts';
import { Panel, h } from './panel.ts';
import { makeTools, MoveTool, PaintTool, SelectTool, type Tool } from './tools.ts';
import { mountXray } from './xray-ui.ts';
import { Viewport, type ViewMode } from './viewport.ts';
import { initViews } from './views-panel.ts';
import { Gesture, HOLD_PX, LONG_PRESS_MS } from './gesture.ts';
import { installPenTouch } from './pen-touch.ts';
import { installPhoneSheet, sheetLower, sheetRaise, sheetTool } from './phone-sheet.ts';
import { installPhoneControls } from './phone-controls.ts';
import * as THREE from 'three';
import { icon, mountIcons } from './icons.ts';
import { describe } from './inspector.ts';
import { mountHouseCheck } from './house-check.ts';
import { mountHouseSettings } from './house-settings.ts';
import { leaveHouseSettings, openHouseSettings } from './house-settings-ways.ts';
import { openSection } from './command-panels.ts';
import { openHaSettings } from './ha-settings.ts';
import { mountHaPart } from './ha-part.ts';
import { mountFieldStepping } from './field-step.ts';
import { mountPanelDivider } from './panel-layout.ts';
import { onToolNote, currentToolNote } from './tool-ui.ts';
import { mountCanvasKeys } from './canvas-keys.ts';
import { barFieldKeys } from './option-bar.ts';
import { barKeyPressed, helpOpen, inBrackets, onKeysChanged, shortcutFor, toggleHelp, written } from './shortcuts.ts';
import { mountKeyLabels } from './key-labels.ts';
import { mountDisplayTips } from './display-tips.ts';
import { mountRender, type RenderOpener } from './render-open.ts';
import { Lens } from './lens.ts';
import { editorPlace } from './walk-place.ts';
import { RealisticView } from './realistic.ts';
import { SurroundingsView } from './surroundings-view.ts';
import { openHomeBuilding } from './home-building.ts';
import { nextSteps } from './panel-house.ts';
import { showWithinMode } from './within-mode.ts';
import { WithinView, withinPlanSvg } from './within-view.ts';
import { mountDetail } from './detail.ts';
import { LineUp } from './align-map.ts';
import { AlignRobotOpener } from './align-robot-open.ts';
import { ShowList } from './show-list.ts';
import { SplitView, splitOpen } from './split-view.ts';
import type { CameraPane } from './camera-moves.ts';
import { wallsNow } from './cutaway.ts';
import { ScanTool } from './tool-scan.ts';
import { KitchenTool } from './tool-kitchen.ts';
import type { ScanFile } from './scan-open.ts';
import { UnderlayTool } from './underlay.ts';
import { keepUnderlayImages } from './underlay-save.ts';
import { restoreHeld } from './house-files.ts';
import { type Clip, copySelection, deleteSelection, keepVisible, pasteClip, pasteCommands } from './selection-actions.ts';
import { SelectionBar } from './selection-bar.ts';
import { wallClash } from './wall-clash.ts';
import { mountContextMenu, type ContextMenu } from './context-menu.ts';
import { exitRoom, frameRoom, mountRoomView } from './room-view.ts';
import type { OpeningTool } from './tool-openings.ts';
import { installPaletteDrop } from './palette-import.ts';
import { mountFirstRoomCard } from './room-dialog.ts';
import { mountLesson } from './lesson.ts';
import { isRoofLevel, roofLevelIndex, roofIndexOfSrc } from '../core/roof-level.ts';
import { roofOutlinesSvg, roofPlanSvg, roofShapes } from './plan-roof.ts';
import { toOwn, toSite } from '../core/frame.ts';
import { mountNorthNeedle } from './north-needle.ts';
import { PRACTICE_LABEL, sourceLabel } from './lesson-steps.ts';
import { droppedHouse, type Dropped } from './drop-open.ts';
import { notHouse, notHouseWords } from './not-house.ts';
import { dismissFileProblem, houseProblem, showFileProblem, Told } from './file-problem.ts';
import { mountDraftOffer } from './draft-offer.ts';
import { mountRecent } from './recent-ui.ts';
import { mountRail } from './rail-head.ts';
import { mountFloorChip } from './floor-chip.ts';
import { type Building, type Shown, buildingAt, floorGroups, groundFloor, keptFloor, manyBuildings, shownFloor, stepLevel } from './building-floors.ts';
import { docHouse, roofOfSelection } from './tool-roof.ts';
import { duplicateRoof, turnRoof } from './roof-actions.ts';
import { buildingName, roofBox, roofBuildings, roofUnderlay, withoutHidden } from './building-view.ts';
import { mountPlotHouses } from './plot-houses.ts';
import { groundFloorOf } from '../geom/settle.ts';
import { baseHash } from './draft-match.ts';
import { rememberRecent, repicture } from './recent.ts';
import { mountDrafts, mountMissing } from './recovery-ui.ts';
import { houseName, pictureUrl, planThumb } from './home-logic.ts';
import { saveProjectDialog } from './save-project-ui.ts';
import { beforeSave, hasHistory, keepFirst, keepMine } from './versions-store.ts';
import { watchDisk } from './disk-watch.ts';
import { mountCameraBack } from './camera-back.ts';
import { HistoryFlash } from './history-flash.ts';
import { mountAlternatives, openAlternatives, saveEditing, showAgain, shownFile } from './alternatives-panel.ts';
import { openStyles } from './styles-fold.ts';
import { designNames, mountDesigns } from './designs-view.ts';
import { openDesigns } from './designs-panel.ts';
import { mountHistoryList } from './history-list-ui.ts';
import { canImportFolder, importFolder } from './folder-import.ts';
import { askExport, exportNote } from './export-ui.ts';
import { archiveOfDraft } from './archive-home.ts';
import { canSaveFile, keepsHere, keepsHouses, openKept } from './kept.ts';
import { downloadCopy, markCopied, mountKept, saveKept } from './kept-ui.ts';
import { findHome, pickHome } from './home-find.ts';
import { mountHome } from './home-ui.ts';
import { homeOf, placeWords, savedWords } from './home-words.ts';
import { mountAutoSave } from './auto-save.ts';
import { adoptFiles } from './kept.ts';
import { mountTabHouse } from './tab-house.ts';
import { startFromPlan } from './start-plan.ts';
import { examplePicture, rememberExamplePicture } from './start-examples.ts';
import { lang, t, chooseLanguage, reloadKeeping, type Lang } from './i18n.ts';
import { keepHidden } from './house-parts-ui.ts';
import { safeBox } from './safe-area.ts';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

perf.mark('scripts read');
mountIcons();
const languageChoice = $<HTMLSelectElement>('#language-choice');
languageChoice.value = lang;
languageChoice.onchange = () => {
  const next = languageChoice.value as Lang;
  languageChoice.value = lang;            // until the page really goes
  if (panel.commitPending()) chooseLanguage(next);
};
mountUnits($<HTMLSelectElement>('#units-choice'), $<HTMLSelectElement>('#grid-step'), () => panel.commitPending());
const vpEl = $('#viewport');
const vp = new Viewport(vpEl);
onCanvasChange(() => vp.requestRender());
const ed = new Editor(vp);
ed.builder.warm();      // the build worker's script loads while the page sets itself up (#787)
const tools = makeTools(ed);
const place = new PlaceTool(ed, () => setTool('select'));
tools.place = place;
tools['wall-edit'] = new WallEditTool(ed, setTool);     // #433: from a selected wall's actions
tools['room-split'] = new RoomSplitTool(ed, setTool);   // #421: from a selected room's actions
tools['mirror-line'] = new MirrorLineTool(ed, () => setTool('select'));   // #210: from Arrange
Object.assign(tools, makeSiteTools(ed));      // the Site level's tools (tool-site.ts)
tools.building = new BuildingTool(ed, setTool);   // add a building: drawn, from a template or a file (#602)
tools.planting = new PlantingTool(ed);       // the planting brush (#448)
const parcelTool = new ParcelTool(ed);       // the property line (#384)
tools.parcel = parcelTool;
parcelView(ed).open = (pick) => { setTool('parcel'); parcelTool.choose(pick); };
Object.assign(tools, makeTerrainTool(ed));    // and its Terrain tool (tool-terrain.ts, #154)
tools.retaining = new RetainingTool(ed, setTool, () => updateGuide());   // suggested retaining walls (#383)
const underlay = new UnderlayTool(ed, () => showRooms(), () => setView('plan'), () => updateGuide());   // plan image to trace over (#224)
tools.underlay = underlay;
const scanTool = new ScanTool(ed, { done: () => { setTool('select'); panel.render(); }, show: (id) => goToFloor(ed.raw.floors.findIndex((f: any) => String(f.id) === id)), panel: () => panel.render(),
  asHouse: (scan) => void openScanAsHouse(scan, true).catch((e) => showFileProblem(scan.name, e)) });   // a room scan against the house (#389)
tools.scan = scanTool;
const kitchenTool = new KitchenTool(ed, { done: () => { if (tool === kitchenTool) setTool('select'); }, options: () => { if (tool === kitchenTool) { kitchenTool.options($('#tool-options')); updateGuide(); } } });
tools.kitchen = kitchenTool;      // a kitchen planner's project put into the house (#1028)
let tool: Tool = tools.select;
const panel = new Panel($('#properties'), ed, {
  remove: removeSelection,
  splitRoom: () => setTool('room-split'),
  mergeRoom: () => {
    const s = ed.selection, room: any = s?.kind === 'room' ? ed.doc?.get(s.path) : null;
    if (room) mergeWith(ed, String(ed.raw.floors[Number(s!.path[1])].id), String(room.key));
  },
  place: (type, extra, piece) => {
    place.choose(type, extra, piece);
    setTool('place');
    sheetLower();
  },
  // the Materials tab (#50): choosing a material arms Paint with it and keeps the tab open
  paint: material => {
    (tools.paint as unknown as { material: string }).material = material;
    setTool('paint');
    panel.setTab('materials');
    sheetLower();
  },
  armed: () => tool.name === 'paint' ? (tool as unknown as { material: string }).material : '',
  tool: () => tool.name,
  scan: () => (tool === scanTool ? scanTool.panel : null),
  shown: sheetRaise,
  show: showInHouse,
  floor: (i) => { if (vp.site || vp.roof || vp.floor !== i) goToFloor(i); },
});
mountReplace((tab) => { if (tool.name !== 'select') setTool('select'); panel.setTab(tab); });      // #724
const going = { ed, toFloor, setSite, setView };
mountHouseSettings(going);      // #868
(window as any).studio = { ed, vp, tools, perf, section: (id: string) => openSection(going, id) };     // for debugging and headless checks
new AutoDims(ed, $<HTMLInputElement>('#auto-dims'), $<HTMLButtonElement>('#auto-dims-show'))   // the plan's automatic dimensions (#434)
  .relink = (id) => { linkAgain(ed, id); setTool('dimension'); };
new OtherFloors(ed, $('#show-floors'));   // the floor above or below under the plan (#226)
new SectionLines(ed);   // section lines on the plan (#439)
new HiddenLayer(ed);    // what is in the walls (#268)
new PlanRobots(ed);     // mowers and vacuums on the plan (#949)
// Find in the house (#427): Ctrl/⌘+K
initFind(ed, { setTool, shownFloor: () => (vp.site ? 'site' : vp.floors[vp.floor]?.id), goTo: (id) => goToLevel(id),
  reveal: (s) => {
    const layer: PlanLayer | undefined = s.path[0] !== 'floors' ? undefined : isPointSelection(s) ? 'electrical' : isDeviceSelection(s) ? 'devices'
      : ({ item: 'items', opening: 'openings', wall: 'walls', room: 'rooms', stair: 'stairs', void: 'stairs' } as Partial<Record<string, PlanLayer>>)[s.kind];
    if (!layer || !vp.hiddenLayers.has(layer) || !(vp.drafting || layer === 'electrical')) return '';
    setLayer(layer, true);
    return t('{layer} shown.', { layer: LAYER_NAMES[layer] });
  },
  material: (id) => { showUses(id); panel.setTab('materials'); },
});
const realistic = new RealisticView(ed, vp, $<HTMLButtonElement>('#realistic'), $('#show-light'));   // the 3D view with Render's light (#415)
(window as any).studio.realistic = realistic;
// Render's map ground, neighbours and Christmas lights while editing, in 3D and on the site plan (#743)
let show: ShowList | undefined, lens: Lens | undefined;
const around = new SurroundingsView(ed, vp, { plan: () => { if (vp.site && vp.drafting) showRooms(); }, changed: () => show?.sync(),
  lineUp: () => void lineUp.start(), planUnder: () => lineUp.planUnder() });
const lineUp = new LineUp({ ed, setSite, setView, toFloor, setTool, tool: () => tool.name, busy: () => drawingNow(), leaveRender: () => render.leave(), redrawPlan: () => { if (vp.site && vp.drafting) showRooms(); } });   // #763
const alignRobot = new AlignRobotOpener({ ed, goTo: (level) => goToLevel(level), showPlan: () => setView('plan'), setTool, tool: () => tool.name, busy: () => drawingNow(), leaveRender: () => render.leave() });   // #953
const within = new WithinView(ed, vp, { root: vp.root, solid: () => vp.mode !== 'plan',       // the building an apartment is in (#917)
  changed: (mode) => { vp.fitSun(); if (mode) { vp.requestRender(); if (vp.drafting) showRooms(); } } });
vp.around = () => within.box();
vp.beforeFrame = (real) => { around.frame(real); within.frame(); lineUp.frame(); };
(window as any).studio.within = within;
(window as any).studio.lineUp = lineUp;
(window as any).studio.alignRobot = alignRobot;
(window as any).studio.around = around;
// the Show list (#755): everything that decides what is seen, the same rows in every view
show = new ShowList({ ed, setSite, setView, toFloor, busy: () => drawingNow(), place: goToPlace,
  parcelShown: () => parcelView(ed).shown,
  state: () => ({ hasParcel: !!parcelView(ed).house?.site.parcel, hasRoof: !!onScreen()?.roofLevel, plain: realistic.reason(), split: splitOpen(), ...around.state() }), lens: () => lens?.draw(), walk: () => (ed.alternative ? t('Not while an alternative is shown') : '') });
$('#show-roof').onclick = () => (vp.roof ? toFloor() : setRoof());
/** To House settings ▸ Place on map, from every level. */
function goToPlace(): void { openHouseSettings('place-on-map'); }

// --- item types ------------------------------------------------------------------------------
const typeList = h('datalist', { id: 'type-list' });
document.body.append(typeList);
for (const { type } of CATALOGUE) typeList.append(h('option', { value: type }));

// --- display options (plan layers, labels, terrain, grid) and the Settings menu (ambient occlusion) ---
let labelsOn = true, dimsOn = true, audioOn = false;
/** The audio layer (#325) over the plan: its sheet units are centimetres, y down. */
const planAudio = (floor: Floor) => `<g class="plan-audio" transform="scale(.01)">${audioLayer(floor, (p) => [p[0] * 100, -p[1] * 100], 9, planWords(floor))}</g>`;
const labelToggle = $('#room-labels') as HTMLInputElement;
const dimToggle = $('#dim-labels') as HTMLInputElement;
const ao = document.querySelector<HTMLInputElement>('#ambient-occlusion')!;
try { ao.checked = localStorage.getItem('home-studio:ao') === 'true'; } catch { /* storage unavailable */ }
let aoBroken = false;
mountDetail($('#detail-choice') as HTMLSelectElement);      // #837
function applyAO() {
  void vp.setAO(ao.checked && vp.mode !== 'plan', () => {
    ao.checked = false;
    ao.disabled = true;
    aoBroken = true;
    $('#settings-menu .ao-note').textContent = t('(unavailable)');
    try { localStorage.removeItem('home-studio:ao'); } catch { /* storage unavailable */ }
  });
}
ao.onchange = () => {
  try { localStorage.setItem('home-studio:ao', String(ao.checked)); } catch { /* storage unavailable */ }
  applyAO();
};
if (ao.checked) applyAO();

const gridButton = $('#grid-visible');
vp.onGrid = step => {
  gridButton.classList.toggle('on', !!step);
  gridButton.setAttribute('aria-pressed', String(!!step));
  const label = step ? spacingLabel(step) : t('off');
  for (const l of document.querySelectorAll('.grid-label')) l.textContent = label;
  gridButton.title = step ? t('Grid: {label}. Click to hide it', { label }) : t('Grid: {label}. Click to show it', { label });
};
gridButton.onclick = () => {
  vp.gridOverride = gridButton.getAttribute('aria-pressed') !== 'true';
  vp.requestRender();
};
const contourToggle = $('#terrain-contours') as HTMLInputElement, reliefToggle = $('#terrain-relief') as HTMLInputElement;
contourToggle.onchange = reliefToggle.onchange = () => showRooms();
labelToggle.onchange = () => { labelsOn = labelToggle.checked; showRooms(); };
dimToggle.onchange = () => { dimsOn = dimToggle.checked; showDims(); };
// Settings (the gear at the right end of the top bar): a small menu that Escape and a click elsewhere close.
const dragAny = $('#drag-any') as HTMLInputElement;      // #483
try { SelectTool.dragsAny = dragAny.checked = localStorage.getItem('home-studio:drag-any') === '1'; } catch { /* storage unavailable */ }
dragAny.onchange = () => { SelectTool.dragsAny = dragAny.checked; try { localStorage.setItem('home-studio:drag-any', dragAny.checked ? '1' : '0'); } catch { /* for this page only */ } };
const emptyDrag = $('#empty-drag') as HTMLSelectElement;      // #773
try { emptyDrag.value = localStorage.getItem('home-studio:empty-drag') === 'pan' ? 'pan' : 'select'; } catch { /* storage unavailable */ }
setEmptyDragSelects(emptyDrag.value !== 'pan');
emptyDrag.onchange = () => { setEmptyDragSelects(emptyDrag.value !== 'pan'); updateGuide(); try { localStorage.setItem('home-studio:empty-drag', emptyDrag.value); } catch { /* for this page only */ } };
const settingsButton = $('#settings-button'), settingsMenu = $('#settings-menu');
function showSettings(open = settingsMenu.hidden): void {
  settingsMenu.hidden = !open;
  $('#open-house-settings').hidden = !ed.doc;
  settingsButton.setAttribute('aria-expanded', String(open));
  if (open) (settingsMenu.querySelector('input:not(:disabled)') as HTMLElement | null)?.focus();
}
settingsButton.onclick = () => showSettings();
$('#open-house-settings').onclick = () => { showSettings(false); settingsButton.focus(); openHouseSettings(); };      // #868
// Tab out of it closes it (#735); a press on its own text leaves the focus on nothing and does not.
settingsButton.parentElement!.addEventListener('focusout', e => { const to = e.relatedTarget as Node | null; if (!settingsMenu.hidden && to && !settingsButton.parentElement!.contains(to)) showSettings(false); });
document.addEventListener('pointerdown', e => { if (!settingsMenu.hidden && !(e.target as HTMLElement).closest('.settings-wrap')) showSettings(false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !settingsMenu.hidden) { e.stopPropagation(); showSettings(false); settingsButton.focus(); }
}, true);
const resetPanelLayout = mountPanelDivider($('main'), $('#panel-divider'));      // #348, #336
$('#reset-panel-layout').onclick = () => { resetPanelLayout(); panel.render(); showSettings(false); settingsButton.focus(); };
const LAYER_NAMES: Record<PlanLayer, string> = { walls: t('Walls'), openings: t('Doors & windows'), rooms: t('Rooms'), items: t('Furniture'), stairs: t('Stairs'), devices: t('Devices'), electrical: t('Electrical') };
const layerMenu = $('#plan-layers .layer-menu');
function setLayer(layer: PlanLayer, on: boolean): void {
  vp.setLayerVisible(layer, on);
  // Never keep a target the user can't see.
  if (!on && vp.drafting && ed.selected.length > 1) keepVisible(ed);
  const s = ed.selection;
  if (!on && vp.drafting && s && (layer === 'devices' ? isDeviceSelection(s) : layer === 'items' ? s.kind === 'item' && !isDeviceSelection(s) : layer === 'openings' ? s.kind === 'opening'
    : layer === 'walls' ? s.kind === 'wall' : layer === 'rooms' ? s.kind === 'room' : layer === 'electrical' ? isPointSelection(s) : s.kind === 'stair' || s.kind === 'void')) ed.select(null);
  renderLayers();
  showRooms();
}
function renderLayers(): void {
  layerMenu.replaceChildren(h('span', { class: 'head' }, t('Layer')), h('span', { class: 'head' }, t('Shown')), h('span', { class: 'head', title: t('Clicks pick this layer first') }, t('Click picks first')));
  const auto = h('input', { type: 'radio', name: 'active-layer', 'aria-label': t('Pick first: the active tool\'s layer') }) as HTMLInputElement;
  auto.checked = vp.activeLayer === null;
  auto.onchange = () => { vp.activeLayer = null; };
  for (const layer of PLAN_LAYERS) {
    // The Furniture row's box keeps the old toggle's id (#plan-items).
    const shown = h('input', { type: 'checkbox', 'data-layer': layer, 'aria-label': t('Show {layer}', { layer: LAYER_NAMES[layer] }), ...(layer === 'items' ? { id: 'plan-items' } : {}) }) as HTMLInputElement;
    shown.checked = !vp.hiddenLayers.has(layer);
    shown.onchange = () => setLayer(layer, shown.checked);
    const first = h('input', { type: 'radio', name: 'active-layer', 'data-active': layer, 'aria-label': t('Pick {layer} first', { layer: LAYER_NAMES[layer] }) }) as HTMLInputElement;
    first.checked = vp.activeLayer === layer;
    first.onchange = () => { vp.activeLayer = layer; };
    layerMenu.append(h('span', {}, LAYER_NAMES[layer]), shown, first);
  }
  layerMenu.append(...(sectionLines(ed)?.layerRow() ?? []), ...(hiddenLayer(ed)?.layerRow() ?? []));
  const audio = h('input', { type: 'checkbox', 'data-audio-layer': '', 'aria-label': t('Show {layer}', { layer: t('Audio') }) }) as HTMLInputElement;
  audio.checked = audioOn;
  audio.onchange = () => { audioOn = audio.checked; showRooms(); audioView.update(); };
  layerMenu.append(h('span', {}, t('Audio')), audio, h('span', {}));
  layerMenu.append(h('span', { class: 'muted' }, t('The active tool\'s layer')), h('span', {}), auto);
}
renderLayers();
vp.onLayers = () => { renderLayers(); showRooms(); ed.drawSelection(); };
const drawing = $('#drawing');
drawing.onclick = () => {
  cancelPointer();
  vp.drawing = !vp.drawing;
  ed.select(null);
  vp.updateVisibility();
  showRooms();
  showDims();                                   // the fixed dimensions: drawn by the plan's dimensions there (#920)
};
const roomTags = new RoomTags(ed.overlay, vp);
const audioView = new AudioView(ed, () => audioOn);      // #325: a selected speaker's or listening place's paths
(window as any).studio.roomTags = roomTags;
{
  const names = new SiteNames(), rooms = ed.overlay.beforePlace;         // the names on the site plan (#608)
  ed.overlay.beforePlace = () => { rooms?.(); if (vp.site && vp.drafting) names.place(vp.drawn, vp.metresPerPixel()); };
}
function showRooms(): void { stage('plan', drawRooms); }
function drawRooms(): void {
  if (ed.alternative && !ed.asTrial) return ed.asDrawn(drawRooms);      // #388
  show?.sync();
  $('#show-layers').hidden = !vp.drafting || vp.site || vp.roof;
  ao.disabled = vp.mode === 'plan' || aoBroken;   // the plan has no lighting to occlude
  $('#settings-menu .ao-note').textContent = aoBroken ? t('(unavailable)') : vp.mode === 'plan' ? t('(3D views only)') : '';
  $('#show-labels').hidden = vp.mode !== 'plan';
  $('#show-terrain').hidden = !(vp.site && vp.drafting && ed.house?.site.terrain);
  const shown = ed.drawnHouse, floor = shown?.floors[vp.floor];      // without the hidden objects (#209)
  vp.setDrawing(vp.site && vp.drafting && shown ? sitePlanSvg(withoutHidden(shown, vp.hiddenBuildings), { rank: true, contours: contourToggle.checked, relief: reliefToggle.checked, ...around.planExtras(shown), within: withinPlanSvg(shown, true) }) : floor && shown && vp.drafting ? vp.roof ? roofPlanSvg(shown, roofUnderlay(shown, vp.roofBuilding) ?? floor, (i) => vp.otherRoof(i)) : (floor.building ? '' : withinPlanSvg(shown)) + underlay.markup() + planDrawing(floor, false, itemTint(shown, ed.raw, showRooms)) + (vp.hiddenLayers.has('electrical') ? '' : electricalMarkup(shown, floor)) + (audioOn ? planAudio(floor) : '') + (shown.roofLevel?.on === floor.id ? roofOutlinesSvg(shown, floor.frame) : '') : '');
  ed.overlay.clearRoomLabels();
  if (!labelsOn || vp.mode !== 'plan' || vp.site || !ed.doc || (vp.drafting && vp.hiddenLayers.has('rooms'))) return;
  if (vp.roof) {
    for (const s of shown ? roofShapes(shown) : []) if (!vp.otherRoof(roofIndexOfSrc(s.roof.src) ?? s.i)) ed.overlay.label('room:' + s.i, s.roof.name, [...toOwn(vp.placedAs, toSite(s.frame, [(s.outline[0] + s.outline[2]) / 2, (s.outline[1] + s.outline[3]) / 2])), vp.floorZ()]);
    return;
  }
  const rooms = floor?.rooms ?? [], tags: RoomTag[] = [];
  for (const room of rooms) {
    try {
      const g = roomGeometry(room), { label } = g;
      // less voids and hatches (#475), hidden ones too: hiding one does not close the floor
      const area = roomInside(ed.stateHouse?.floors[vp.floor] ?? floor!, room).net;
      const name = 'room:' + room.src;
      ed.overlay.label(name, (room.name || room.key) + '\n' + showArea(area), [label[0], label[1], vp.floorZ()]);
      tags.push({ name, geometry: g });
    } catch { /* Invalid drafts have a repair message in the inspector. */ }
  }
  // off the furniture, the symbols and each other (#571); held still while something is dragged
  if (floor) roomTags.set(floor, tags, !!downAt?.dragging);
}

// --- dimensions of the selected wall and the scale bar (P07): display only, never an edit ----------
let dimsScale = 0;
function showDims(): void {
  if (ed.alternative && !ed.asTrial) return ed.asDrawn(showDims);
  ed.overlay.set('dims', null);
  ed.overlay.clearLabels('dim:');
  dimsScale = showDimensions(ed, dimsOn);
  guideLayer(ed).draw();
  sizeLabels(ed).draw(dimsOn && tool.name === 'select');      // the selection's own size (#344)
  const s = ed.selection;
  const src = s?.kind === 'wall' ? s.src : s?.kind === 'opening' ? s.wall : undefined;
  if (!dimsOn || vp.mode !== 'plan' || !src || !ed.doc || ed.bare || ed.floorOfSrc(src) !== vp.floor) return;
  const { walls, openings } = planScene(ed.raw, null, vp.floor, (x) => ed.states.out(x)), w = walls.find(x => x.src === src);
  if (!w) return;
  const d = wallDims(w, walls, openings);
  // a number here opens the field where a new length is typed (#453)
  const type = (span: () => SpanOr) => () => {
    if (tool.name !== 'select') return;
    const s = span();
    if ('refused' in s) ed.toast(s.refused); else typeLength(ed).open(s);
  };
  const mpp = dimsScale = vp.metresPerPixel(), z = vp.floorZ() + 0.03, tick = 5 * mpp;
  const g = new THREE.Group();
  let n = 0;
  const labels = () => n++;
  const dim = (a: [number, number], b: [number, number], text: string, color: string, cls = 'dim', side = 0, onClick?: () => void) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * tick, ny = dx / L * tick;
    g.add(polyline([[a[0], a[1], z], [b[0], b[1], z]], color));
    for (const p of [a, b]) g.add(polyline([[p[0] - nx, p[1] - ny, z], [p[0] + nx, p[1] + ny, z]], color));
    const mid: [number, number, number] = [(a[0] + b[0]) / 2 + Math.sign(side) * nx * 2, (a[1] + b[1]) / 2 + Math.sign(side) * ny * 2, z];
    ed.overlay.label('dim:' + n++, text, mid, { className: cls, span: [[a[0], a[1], z], [b[0], b[1], z]], ...(onClick ? { onClick } : {}) });
  };
  /** ... from u0 to u1 metres along the wall, s to its left: with the curve of a curved wall (#543). */
  const run = (u0: number, u1: number, s: number, ...rest: [string, string, string, number, () => void]) => {
    const { arc } = w, n = arc ? Math.max(2, Math.ceil((u1 - u0) / 0.25)) : 1;
    if (!arc) return dim(alongWall(w, u0, s), alongWall(w, u1, s), ...rest);
    const at = (k: number, off = 0): [number, number, number] => [...alongWall(w, u0 + (u1 - u0) * k / n, s + off), z];
    g.add(polyline(Array.from({ length: n + 1 }, (_, k) => at(k)), rest[1]), polyline([at(0, -tick), at(0, tick)], rest[1]), polyline([at(n, -tick), at(n, tick)], rest[1]));
    ed.overlay.label('dim:' + labels(), rest[0], at(n / 2, rest[3] * tick * 2), { className: rest[2], span: [at(0), at(n)], onClick: rest[4] });
  };
  const near = w.thickness / 2 + 16 * mpp, far = w.thickness / 2 + 38 * mpp;
  run(0, d.centre, -near, t('centre {length}', { length: lengthLabel(d.centre) }), '#4f5f59', 'dim', -1, type(() => wallLengthSpan(w, walls, false)));
  run(d.start, d.end, far, t('clear {length}', { length: lengthLabel(d.clear) }), '#a0561a', 'dim clear', 1, type(() => wallLengthSpan(w, walls, true)));
  if (d.chain.length > 1) for (const c of d.chain) run(c.a, c.b, near, lengthLabel(c.b - c.a), c.opening === undefined ? '#4f5f59' : '#2c6f80', 'dim', 1, type(() => wallPieceSpan(w, openings, c.a, c.b)));
  for (const o of d.offsets) dim(o.a, o.b, lengthLabel(o.length), '#4f5f59');
  ed.overlay.set('dims', g);
}
const scaleEl = h('div', { class: 'scale-bar', 'aria-label': t('Scale') });
scaleEl.append(h('span'), h('div', { class: 'bar' }));
vpEl.append(scaleEl);
const afterRender = vp.onRender;
vp.onRender = () => {
  afterRender?.();
  scaleEl.hidden = vp.mode !== 'plan';
  if (scaleEl.hidden) return;
  const mpp = vp.metresPerPixel(), bar = scaleBar(mpp, 90);
  scaleEl.firstElementChild!.textContent = lengthLabel(bar.metres).replace(/\.00 m$/, ' m');
  (scaleEl.lastElementChild as HTMLElement).style.width = bar.px.toFixed(1) + 'px';
  // Keep the dimension lines a fixed number of pixels from the wall as the plan zooms.
  if (dimsScale && Math.abs(mpp / dimsScale - 1) > 0.04) queueMicrotask(showDims);
};
ed.on(what => { if (what === 'selection' || what === 'model') showDims(); });
wallClash(ed);                      // furniture a drag puts into a wall is outlined and named (#361)
ed.onLive.add(() => {
  if (vp.mode === 'plan') ed.asDrawn(showRooms);   // net areas as the dragged opening would leave them (#494)
  if (ed.selection?.kind !== 'opening') ed.asDrawn(showDims);     // a sliding opening shows its own (tool-opening-drag.ts)
});

// --- tools ----------------------------------------------------------------------------------
// --- the Site level: its own tools in the rail (tool-site.ts); the floor-building tools step aside -----
const SITE_TOOLS = ['building', 'paths', 'fences', 'areas', 'planting', 'terrain', 'parcel'], FLOOR_TOOLS = ['dimension', 'walls', 'openings', 'rooms', 'devices', 'stairs'];
FLOOR_TOOLS.push('roof');                       // the Roof tool (tool-roof.ts) puts roofs on a floor's walls
FLOOR_TOOLS.push('underlay');
FLOOR_TOOLS.push('scan');                       // the review of a room scan, from File > Open file (#389)
FLOOR_TOOLS.push('wall-edit', 'room-split');
guideLayer(ed).mount($<HTMLInputElement>('#guides-shown'));      // shown or hidden, also with other tools (#376)
FLOOR_TOOLS.push('guides');                     // construction guides (tool-guides.ts, #211)
FLOOR_TOOLS.push('section');                    // section lines (tool-section.ts, #439)
FLOOR_TOOLS.push('hidden');                     // runs in the walls (tool-hidden.ts, #268)
SITE_TOOLS.push('retaining');                   // from the Ground section, not the rail (tool-retaining.ts, #383)
const DRAWING_LAYERS: Partial<Record<string, PlanLayer>> = {
  walls: 'walls', rooms: 'rooms', openings: 'openings', place: 'items', devices: 'devices', stairs: 'stairs',
};
let revealedLayer = '';
const ROOF_TOOLS = ['select', 'roof', 'measure', 'paint'];
const toolAtLevel = (name: string) => !(vp.site ? FLOOR_TOOLS : SITE_TOOLS).includes(name);
function showToolLevel(): void {
  for (const b of document.querySelectorAll<HTMLElement>('#tools [data-level]')) b.hidden = b.dataset.level !== (vp.site ? 'site' : 'floor');
}
/** The house whose floors, roofs and plot are on screen: an alternative's own while one is shown (#388). */
const onScreen = () => (ed.alternative ? ed.drawnHouse : ed.house);
/** Frame the whole garden at the Site level, else the floor. */
function fitView(): void {
  const house = onScreen();
  if (!vp.site || !house) {
    const image = vp.roof ? null : underlay.shownOutline; // a shown plan image is part of what Fit frames (#377)
    if (!image) return vp.frame();
    const box = vp.modelBox(true);
    for (const [x, y] of image) box.expandByPoint(new THREE.Vector3(x, y, vp.floorZ()));
    return vp.frame(box);
  }
  let [x0, y0, x1, y1] = siteBounds(house);
  for (const [x, y] of house.site.parcel?.outline ?? []) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  vp.frame(new THREE.Box3(new THREE.Vector3(x0, y0, 0), new THREE.Vector3(x1, y1, 3)));
}
// The Site level has a camera of its own (#569): the whole plot the first time a view mode is shown there, then as
// it was left. The floors get theirs back on leaving, so going between levels never zooms them out (#91).
type Camera = ReturnType<typeof vp.keepCamera>;
let floorCamera: Camera | null = null, siteCamera: Camera | null = null;
const siteSeen = new Set<ViewMode>();
function forgetSiteCamera(): void { floorCamera = siteCamera = null; siteSeen.clear(); inView = undefined; }
/** Fit the plot if this view mode has not been shown at the Site level yet. */
function fitSiteOnce(): void {
  if (!vp.site || siteSeen.has(vp.mode)) return;
  siteSeen.add(vp.mode);
  fitView();
}
function setSite(): void {
  if (vp.site || !ed.doc) return;
  leaving();
  exitRoom(ed);
  cancelPointer();
  vp.setRoof(false);
  floorCamera = vp.keepCamera();
  const keep = ['select', 'paint', 'measure'].includes(tool.name) ? tool.name : 'select';
  tool.deactivate();
  vp.setSite(true);
  vp.siteZ = onScreen()?.site.grade ?? 0;
  ed.select(null);
  showToolLevel();
  tool = tools.select;
  setTool(keep);
  showRooms();
  renderFloors();
  if (!(siteSeen.has(vp.mode) && siteCamera && vp.restoreCamera(siteCamera))) { siteSeen.delete(vp.mode); fitSiteOnce(); }
  ed.drawSelection();
  showDims();
  panel.render();
}

toolSwitch.to = (name) => setTool(name);      // #762: Walls or Fences to their Railing mode and back
function setTool(name: string): void {
  if (name === 'move') name = 'select';      // one tool since #360; old links and habits still work
  const next = tools[name];
  if (!next || !toolAtLevel(name)) return;
  if (name !== 'select' && ed.lookOnly()) return;             // an alternative is only looked at (#388)
  if (vp.roof && !ROOF_TOOLS.includes(name)) setFloor(underRoof());   // it needs a floor: the top one, under the roof
  cancelPointer();
  revealedLayer = '';
  if (name === 'dimension') {
    if (!dimsOn) revealedLayer = t('Dimensions shown.');
    dimsOn = dimToggle.checked = true;
    setView('plan');
    ed.select(null);
  }
  if (name === 'underlay') { setView('plan'); ed.select(null); }
  if (name === 'mirror-line') setView('plan');      // the selection stays: it is what gets mirrored
  if (name === 'guides' || name === 'section' || name === 'hidden') { setView('plan'); ed.select(null); }
  tool.deactivate();
  const reviewed = name !== 'scan' && scanTool.end();
  tool = next;
  if (reviewed) panel.render();                               // its list was in the panel
  const layer = DRAWING_LAYERS[name];
  if (layer && (vp.drafting || name === 'devices') && vp.hiddenLayers.has(layer)) {
    setLayer(layer, true);
    revealedLayer = t('{layer} shown.', { layer: LAYER_NAMES[layer] });
  }
  tool.activate();
  // The hidden place tool belongs to the Furniture button, so a tool is always lit.
  $('#tools-more').setAttribute('aria-expanded', 'false');
  $('#tools-more').classList.toggle('on', name === 'paint' || name === 'measure' || name === 'dimension' || name === 'underlay' || name === 'guides' || name === 'section' || name === 'hidden');
  const lit = name === 'railings' ? (vp.site ? 'fences' : 'walls') : name === 'place' ? 'furniture' : name === 'wall-edit' || name === 'room-split' || name === 'mirror-line' ? 'select' : name === 'retaining' ? 'terrain' : name;
  for (const b of document.querySelectorAll<HTMLButtonElement>('#tools [data-tool]')) {
    b.classList.toggle('on', b.dataset.tool === lit);
    b.setAttribute('aria-pressed', String(b.dataset.tool === lit));
  }
  const tb = document.querySelector<HTMLButtonElement>(`#tools [data-tool="${lit}"]`);
  $('#ctx-tool').replaceChildren(...(tb ? [icon(tb.dataset.icon ?? ''), tb.querySelector('.txt')!.textContent!] : []));
  $('#ctx-tool').hidden = name === 'scan' || name === 'retaining' || name === 'place' || name === 'wall-edit' || name === 'room-split' || name === 'mirror-line';      // their options name what they do
  const opts = $('#tool-options');
  opts.innerHTML = '';
  const paint = $('#paint-options');
  paint.replaceChildren();
  tool.options(name === 'paint' ? paint : opts);
  if (name === 'paint') panel.setTab('properties');
  vp.showGrid = ['walls', 'rooms', 'measure', 'dimension', 'openings', 'paths', 'fences', 'railings', 'areas', 'terrain', 'parcel', 'devices', 'stairs', 'guides', 'section', 'hidden'].includes(name);
  vp.autoLayer = ({ walls: 'walls', openings: 'openings', rooms: 'rooms', devices: 'devices' } as Record<string, PlanLayer>)[name] ?? null;
  vp.updateVisibility();
  showDims();                                   // the selection's size is shown with the Select tool only
  status();
  sheetTool(name);
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#tools [data-tool]')) {
  b.dataset.icon = b.querySelector('use')?.getAttribute('href')?.slice(3) ?? '';
  b.onclick = () => {
    if (b.dataset.tool === 'furniture') return openFurniture();
    setTool(b.dataset.tool!);
    if (tool.name === b.dataset.tool) sheetTool(tool.name, true);
  };
}
const moreTools = $('#tools-more');
moreTools.onclick = () => moreTools.setAttribute('aria-expanded', String(moreTools.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('pointerdown', e => {
  if (!(e.target as Element).closest('#tools-more, #extra-tools')) moreTools.setAttribute('aria-expanded', 'false');
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && moreTools.getAttribute('aria-expanded') === 'true') {
    moreTools.setAttribute('aria-expanded', 'false');
    moreTools.focus();
    e.stopPropagation();
  }
}, true);
/** The Furniture button and I: show the furniture library and put the cursor in its search. */
function openFurniture(): void {
  if (!ed.doc) return;
  if (tool.name !== 'place' && tool.name !== 'select') setTool('select');      // not the tool from before: a click on the plan must not add a door (#684)
  panel.setTab('furniture');
  const search = document.querySelector<HTMLInputElement>('#properties .catalogue input');
  search?.scrollIntoView({ block: 'nearest' });
  if (!matchMedia('(pointer: coarse)').matches) search?.focus();      // on touch that would open the keyboard over the library
}
$('#delete').onclick = removeSelection;

/** Ctrl/⌘ with C, V or D (#360). False leaves the key to the browser: text that is marked, or nothing to paste. */
let clip: Clip | null = null;
function clipboardKey(k: string): boolean {
  if (ed.lookOnly()) return true;
  if (k === 'c') {
    if (!ed.selection || String(getSelection() ?? '')) return false;
    clip = copySelection(ed) ?? clip;
    return true;
  }
  if (k === 'd') {
    if (duplicateRoof(ed) || vp.roof) return true;
    const own = copySelection(ed, true);
    if (own) pasteClip(ed, own, null);
    return true;
  }
  if (!clip) return false;
  if (vp.roof) setFloor(underRoof());
  if (pasteClip(ed, clip, pasteTo(hovered)) && tool.name !== 'select') setTool('select');
  return true;
}
/** The point of the floor or ground under the pointer, where a paste goes. */
function pasteTo(at: PointerEvent | null): [number, number] | null {
  const p = at && (vp.site ? vp.sitePoint(at, ed.house?.site) : vp.floorPoint(at));
  return p ? [p[0], p[1]] : null;
}

/** Delete: what goes, the selection put right and the rooms that follow are one draw of the side panel (#786). */
function removeSelection(): void { ed.allAtOnce(removeNow); }
function removeNow(): void {
  const s = ed.selection;
  if (!s || !ed.doc) return;
  if (ed.selected.every(isPointSelection)) return deletePoints(ed);
  if (ed.selected.length > 1) return deleteSelection(ed);
  if (isDeviceSelection(s)) {
    const { binding, cmds } = deviceDeletion(ed, s);
    const go = () => { if (ed.edit(d => applyCommands(d, cmds))) ed.select(null); };
    if (!binding) return go();
    void askYes(t('Delete this entry and remove its binding to {binding}?', { binding }), t('Delete'), true).then((ok) => { if (ok) go(); });
    return;
  }
  if (s.kind === 'item' && s.uid && tool instanceof SelectTool && tool.selected.length) return tool.deleteItems();
  const cmds = partDeletion(ed, s);
  if (cmds) { if (ed.edit(d => applyCommands(d, cmds))) ed.select(null); return; }
  const rooms = wallRooms(ed, s);
  deleteWithRooms(ed, (d) => removeAt(d, s.path), [() => rooms], () => ed.select(null));
}

// Several things at once (#209): the Selection menu in the tool bar and the hidden / locked notice.
const selectionBar = new SelectionBar(ed, tools.select as SelectTool, () => tool.name, setTool);
selectionBar.mirrorTool = () => tools['mirror-line'] as MirrorLineTool;
keepHidden(ed);   // what is hidden in the view, kept in this browser per house (#843)

// --- views and floors ---------------------------------------------------------------------------
function setView(mode: ViewMode): void {
  if (!['floor', 'plan'].includes(mode)) return;
  cancelPointer();
  if (mode !== 'plan') split.close();                     // side by side is the plan beside 3D (#220)
  if (mode !== 'plan' && (tool.name === 'dimension' || tool.name === 'underlay' || tool.name === 'guides' || tool.name === 'section' || tool.name === 'hidden' || tool.name === 'mirror-line')) setTool('select');
  if (vp.mode !== mode) {
    tool.deactivate();
    const wasPlan = vp.mode === 'plan';
    vp.setMode(mode);
    fitSiteOnce();
    if (ao.checked && wasPlan !== (mode === 'plan')) applyAO();
    tool.activate();
    frameRoom(ed);                   // an isolated room is framed in either view
  }
  status();
  showRooms();
  for (const b of document.querySelectorAll<HTMLButtonElement>('#views [data-view]')) b.classList.toggle('on', b.dataset.view === mode);
  realistic.sync();
  split.sync();
  ed.drawSelection();
  showDims();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#views [data-view]')) b.onclick = () => { render.leave(); split.close(); setView(b.dataset.view as ViewMode); };
// Render (#79): the draft in the shared viewer with simulated states; leaving restores the editor as it was.
const renderBtn = $<HTMLButtonElement>('#render-button');
let cutBefore = false;      // half walls when Live opened, which nobody had chosen: they come back after it
const render: RenderOpener = mountRender({ ed, el: vpEl, view: {
  walls: () => ({ whole: vp.wholeWalls, lower: vp.autoHalfWalls, gables: false }),
  lens: () => lens!.choice(),
  rows: (floor, walls, lensAt) => show?.lend(floor, walls && lensAt ? { whole: walls, auto: walls, lens: lensAt } : {}),
  key: (e) => {
    const at = e.target as HTMLElement | null, row = $<HTMLButtonElement>('#whole');
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || at?.closest?.('select, textarea, dialog, input:not([type=range], [type=checkbox])') || shortcutFor(e)?.id !== 'whole') return false;
    if (!row.disabled) row.click();
    return true;
  },
}, changed: (on) => {
  // Live opens with whole walls, as side by side does (#780), unless half walls were asked for
  if (on) { cutBefore = !vp.wholeWalls && !cutChosen; if (cutBefore) setWholeWalls(true); }
  else if (cutBefore) { cutBefore = false; setWholeWalls(false); }
  if (on) { releaseXray(); show?.open(false); lineUp.stop(); alignRobot.stop(); }
  renderBtn.classList.toggle('on', on);
  renderBtn.setAttribute('aria-pressed', String(on));
  for (const b of document.querySelectorAll<HTMLButtonElement>('#views [data-view]')) b.classList.toggle('on', !on && b.dataset.view === vp.mode);
  split.block('render', on);
} }, { button: renderBtn, walk: $('#walk'), made: (m) => { (window as any).studio.render = m; } });      // Live itself is fetched later (#985)
lens = new Lens(vp, () => (render.walking.active ? 'walk' : render.active ? 'live' : 'edit'), () => render.viewChanged());
// "Side by side" (#220): the plan beside a 3D pane of its own camera (split-view.ts).
const split = new SplitView({ ed, work: $('#work'), views: $('#views'), tool: () => tool.name, showPlan: () => setView('plan'), fit: () => fitView(),
  // #780: the 3D pane shows whole walls, as a freshly opened house does, unless half walls were asked for
  opening: () => { if (!cutChosen) setWholeWalls(true); }, changed: () => show?.sync(), toggleWalls: () => $('#whole').click() });
$('#split-view').onclick = () => { render.leave(); split.toggle(); };
(window as any).studio.split = split;
renderBtn.onclick = () => render.toggle();
// Render (#823): a picture by the renderer on this Mac, of what is shown and from where the 3D view looks
$('#picture-button').onclick = async () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  (await import('./picture-panel.ts')).openPicture(ed);
};
// Walk (#586): from the 3D view, Render in walk mode where the editor looks; in Render, where Render looks.
$('#walk').onclick = () => render.walk(render.active ? undefined : editorPlace(ed));
(window as any).studio.render = render;
// Editor preference only: never written to the house document.
try { vp.autoHalfWalls = localStorage.getItem('home-studio:auto-half-walls') !== 'false'; } catch { /* storage unavailable */ }
$('#auto-half-walls').onclick = () => {
  vp.autoHalfWalls = !vp.autoHalfWalls;
  try { localStorage.setItem('home-studio:auto-half-walls', String(vp.autoHalfWalls)); } catch { /* storage unavailable */ }
  show?.sync();
  vp.requestRender();
  render.viewChanged();
};
function setWholeWalls(on: boolean): void {
  vp.wholeWalls = on;
  show?.sync();
  vp.updateVisibility();
  ed.drawSelection();
  render.viewChanged();
}
let cutChosen = false;      // half walls asked for (H, the row) since the house was opened
$('#whole').onclick = () => { cutBefore = false; cutChosen = vp.wholeWalls; setWholeWalls(!vp.wholeWalls); };
$('#property-line').onclick = () => {
  parcelView(ed).shown = !parcelView(ed).shown;
  show?.sync();
};
function setSurroundings(on: boolean): void {
  vp.showContext = on;
  show?.sync();
  vp.updateVisibility();
}
$('#site').onclick = () => {
  cancelPointer();
  if (vp.showContext) ed.select(null);
  setSurroundings(!vp.showContext);
};
$('#frame').onclick = (e) => e.shiftKey ? void fitSelection() : fitView();
$('#zoom-in').onclick = () => vp.zoomBy(1.25);
$('#zoom-out').onclick = () => vp.zoomBy(1 / 1.25);

/** Frame the selection: its built objects, else its plan footprint (walls share their objects). */
function fitSelection(on: { frame(box: THREE.Box3): void } = vp): boolean {
  const s = ed.selection;
  if (!s || !ed.house) return false;
  const box = new THREE.Box3();
  const fi = s.uid ? vp.floor : ed.floorOfSrc(s.wall ?? s.src ?? '');
  const f = ed.house.floors[fi];
  const z0 = f?.z ?? vp.floorZ(), z1 = z0 + (vp.mode === 'floor' && !wallsNow(vp).whole ? f?.cut ?? 1.2 : f?.height ?? 2.5);
  const add = (pts: [number, number][]) => { for (const [x, y] of pts) box.expandByPoint(new THREE.Vector3(x, y, z0)).expandByPoint(new THREE.Vector3(x, y, z1)); };
  if (s.kind === 'wall' || s.kind === 'opening') {
    const w = floorWalls(ed.raw, fi).find(x => x.src === (s.wall ?? s.src));
    if (!w) return false;
    const op = s.kind === 'opening' ? planScene(ed.raw, null, fi).openings.find(o => o.wall === s.wall && o.index === s.index) : null;
    add(op ? wallShape(w, w.thickness, op.a, op.b) : wallShape(w));
  } else {
    vp.root.updateMatrixWorld(true);
    const inv = vp.root.matrixWorld.clone().invert();
    for (const o of vp.objectsWhere(x => s.uid ? x.uid === s.uid || String(x.uid ?? '').startsWith(s.uid + '/') : !!s.src && x.src === s.src)) {
      box.union(new THREE.Box3().setFromObject(o).applyMatrix4(inv));
    }
    if (box.isEmpty() && s.kind === 'room') {
      const room = f?.rooms.find(r => r.src === s.src);
      if (room) add(room.points ?? room.rects.flatMap(r => [[r[0], r[1]], [r[2], r[3]]] as [number, number][]));
    }
  }
  if (box.isEmpty()) return false;
  on.frame(box.expandByVector(new THREE.Vector3(0.3, 0.3, 0)));
  return true;
}

function setFloor(i: number): void {
  leaving();
  showFloor(i);
  arrived();
}
function showFloor(i: number): void {
  if (i < 0 || i >= vp.floors.length) return;
  exitRoom(ed);
  cancelPointer();
  if (vp.site) {
    const keep = SITE_TOOLS.includes(tool.name) ? 'select' : tool.name;
    tool.deactivate();
    siteCamera = vp.keepCamera();
    vp.setSite(false);
    if (!(floorCamera && vp.restoreCamera(floorCamera))) vp.frame();      // this view mode was never on a floor
    showToolLevel();
    tool = tools.select;
    setTool(keep);
  }
  const wasRoof = vp.roof;
  vp.setRoof(false);
  vp.changeFloor(i);
  if (wasRoof) {                                            // the tool bar and the view's buttons come back
    setTool(tool.name);
  }
  showDims();
  showRooms();
  ed.select(null);
  tool.deactivate();
  tool.activate();
  renderFloors();
  ed.drawSelection();
  panel.render();
}

// a double click on a building in the site plan or the 3D site view opens it (#598)
ed.openBuilding = (b) => openFromSite(() => {
  const own = ed.house && groundFloorOf(ed.house.floors, b, ed.house.site), i = own ? vp.floors.findIndex((f) => f.id === own.id) : -1;
  setFloor(i >= 0 ? i : groundFloor(vp.floors, b, ed.house?.site.grade));
});

ed.openRoof = (s) => {
  const at = roofOfSelection(s), house = at && docHouse(ed);
  if (!house) return;
  setTool('select');
  openFromSite(() => setRoof(roofBuildings(house)?.get(at.i) ?? null));
  ed.select(s);
};

solarPick.open = () => { if (ed.selection?.kind === 'roof' && vp.site) ed.openRoof(ed.selection); else if (!vp.roof) setRoof(); solarPick.want = true; setTool('roof'); };      // #878

/** The building on screen (#598); undefined at the Site level, which all of them share. */
const shownBuilding = () => (vp.site ? undefined : vp.roof ? vp.roofBuilding : buildingAt(vp.floors, vp.floor));

// The building the floor and roof views' cameras are on (#738). However another one is reached (list, keys,
// search, undo), the view shown frames it, and the other one (3D or plan) does when it is next shown.
let inView: Building | undefined;
function leaving(): void { if (!vp.site) inView = shownBuilding(); }
function frameAnew(): void { vp.forgetOtherViews(); vp.frame(); }
function arrived(): void {
  const to = shownBuilding();
  if (to === undefined) return;
  if (inView !== undefined && to !== inView && manyBuildings(vp.floors)) frameAnew();
  inView = to;
}
// at the roof level of one building among several, "the whole floor" is that building's roofs, not the house's
vp.roofFocus = () => { const house = onScreen(); return house && manyBuildings(vp.floors) ? roofBox(house, vp.roofBuilding) : undefined; };

/** A building opened from the site is framed even when it was the last one looked at. */
function openFromSite(open: () => void): void {
  const fromSite = vp.site;
  open();
  if (fromSite && manyBuildings(vp.floors)) frameAnew();
}

/** From the roof level or the whole plot, to the floor last shown. */
function toFloor(): void { setFloor(vp.roof ? underRoof() : vp.floor); }
/** The floor under the roofs on screen: a detached building's own top one. */
const underRoof = (): number => (vp.roofBuilding ? floorGroups(vp.floors).find((g) => g.building === vp.roofBuilding)?.floors[0] : undefined) ?? vp.floor;

/** At the roof level: to another building's roofs. */
function turnRoofs(building: Building): void {
  vp.roofBuilding = building;
  vp.updateVisibility();
  showRooms();
  renderFloors();
  tool.deactivate();
  tool.activate();
  panel.render();
  arrived();
}
// a roof chosen by name (the lists, search) on another building: its roof level, not this one's with that roof
ed.on((what) => {
  const at = what === 'selection' && vp.roof ? roofOfSelection(ed.selection) : null, house = at && docHouse(ed);
  const of = house ? roofBuildings(house)?.get(at!.i) : undefined;
  if (of === undefined || of === vp.roofBuilding) return;
  leaving();
  turnRoofs(of);
  ed.drawSelection();
});

/** The roof level (#423), the floor list's entry over the top floor: the floor under it stays the viewed one.
 *  It is one level for the whole house; `building` is the one it was opened from, framed and listed first (#598). */
function setRoof(building = vp.roof ? vp.roofBuilding : buildingAt(vp.floors, vp.floor)): void {
  const house = onScreen(), i = vp.floors.findIndex((f) => f.id === house?.roofLevel?.on);
  if (i < 0 || (vp.roof && vp.roofBuilding === building)) return;
  leaving();
  if (vp.roof) {                                            // from one building's roofs to another's
    ed.select(null);
    return turnRoofs(building);
  }
  const keep = ROOF_TOOLS.includes(tool.name) ? tool.name : 'select';
  showFloor(i);
  tool.deactivate();
  vp.roofBuilding = building;
  vp.setRoof(true);
  tool = tools.select;
  setTool(keep);
  showRooms();
  renderFloors();
  ed.select(null);
  panel.render();
  inView = building;
  if (manyBuildings(vp.floors)) frameAnew();
}
/** A floor by its place in the file (the roof level is the last one there, not one of the viewport's). */
const goToFloor = (i: number): void => (i === roofLevelIndex(ed.raw) ? setRoof() : setFloor(i));

const updateFloorChip = mountFloorChip();
const updateRail = mountRail(() => ({ open: !!ed.doc, site: vp.site, roof: vp.roof }), () => setSite());   // #796
function renderFloors(): void {
  updateRail();
  const el = $('#floors');
  // a rebuilt list must not drop the keyboard's place (#598)
  const focused = el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
  el.innerHTML = '';
  if (!vp.floors.length) return updateFloorChip();
  // Like a lift panel: the highest floor on top.
  el.append(h('span', { class: 'lbl' }, t('Floor')));
  const level = onScreen()?.roofLevel;
  if (vp.roof && level) {                                   // floors may have changed under the roof
    const on = vp.floors.findIndex((f) => f.id === level.on);
    if (on >= 0 && on !== vp.floor) vp.changeFloor(on);
  }
  // With detached buildings (#598) each has its own floors and roof under its name; the site is shared below.
  const groups = floorGroups(vp.floors), many = groups.length > 1;
  if (vp.roof && !groups.some((g) => g.building === vp.roofBuilding)) vp.roofBuilding = groups[0].building;
  const press = (b: HTMLButtonElement, key: string, on: boolean, click: () => void) => {
    b.dataset.key = key;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.onclick = click;
    return b;
  };
  const current = shownBuilding() ?? buildingAt(vp.floors, vp.floor);
  shown = { ...shownFloor(vp.floors, vp.floor), source: ed.source };
  for (const g of groups) {
    const name = buildingName(g.building);
    const box = many ? h('div', { class: 'bgroup', role: 'group', 'aria-label': name }, h('span', { class: 'bname', title: name }, name)) : el;
    if (many) el.append(box);
    const add = (b: HTMLButtonElement, label: string) => {
      if (many) { b.dataset.group = g.building ?? ''; b.dataset.chip = label === name ? name : `${name} · ${label}`; }
      box.append(b);
    };
    if (level || vp.roof) {
      const label = level && level.name !== 'Roof' ? level.name : t('Roof');
      const b = h('button', { 'data-roof': '', title: t('The roofs, seen from above') }, label) as HTMLButtonElement;
      add(press(b, `roof ${g.building ?? ''}`, vp.roof && (!many || vp.roofBuilding === g.building),
        () => setRoof(g.building)), label);
    }
    for (const i of g.floors) {
      const f = vp.floors[i];
      const b = h('button', { title: saidIn(t('{id} · z {z} m · floor up, down: PageUp, PageDown', { id: f.id, z: f.z }), [[f.z, f.z]]) }, f.name) as HTMLButtonElement;
      add(press(b, `floor ${f.id}`, i === vp.floor && !vp.site && !vp.roof, () => openFromSite(() => setFloor(i))), f.name);
    }
  }
  // The Site level sits at the bottom: the whole house and the garden.
  const site = h('button', { 'data-site': '', title: t('Whole plot: the land, the house and the garden') }, t('Whole plot')) as HTMLButtonElement;
  el.append(press(site, 'site', vp.site, () => setSite()));
  if (many) el.dataset.group = current ?? ''; else delete el.dataset.group;
  if (focused) [...el.querySelectorAll<HTMLElement>('button')].find((b) => b.dataset.key === focused)?.focus({ preventScroll: true });
  updateFloorChip();
}

/** The floor the list last showed: an undo or an edit that takes floors away keeps to its building (#598). */
let shown: (Shown & { source: unknown }) | null = null;
function keepShownFloor(): void {
  if (!shown || shown.source !== ed.source || vp.site || vp.roof || !vp.floors.length) return;
  if (!manyBuildings(vp.floors) && !shown.building) return;
  const i = keptFloor(vp.floors, shown, vp.floor), moved = vp.floors[i]?.id !== shown.id;
  if (i !== vp.floor) vp.changeFloor(i);
  else if (!moved) return;
  if (moved) { inView = shown.building; arrived(); }
  showDims();
  ed.drawSelection();
  panel.render();
}

/** 'site', 'roof' (or 'roof:<building>') or a floor's id (#339, #347). */
function goToLevel(level: string): void {
  if (level === 'site') return setSite();
  if (level === 'roof') return setRoof();
  if (level.startsWith('roof:')) return setRoof(level.slice(5) || null);
  const i = vp.floors.findIndex((f) => f.id === level);
  if (i >= 0 && (vp.site || vp.roof || i !== vp.floor)) setFloor(i);
}

/** The two labels the editor gives a source itself; a file's or a folder's name is shown as it is. */

// --- status ---------------------------------------------------------------------------------------
const guide = h('div', { id: 'drawing-guide' });
const step = h('span', { role: 'status' });
const finish = h('button', {}, t('Finish')) as HTMLButtonElement;
const cancel = h('button', {}, t('Cancel')) as HTMLButtonElement;
guide.append(step, finish, cancel);
$('#context-bar').append(guide);   // #142: the step text and Finish/Cancel live in the floating tool bar
// #92: the bar's height, so the floor switcher above it clears it when it wraps onto more rows
new ResizeObserver(() => {
  $('#viewport').style.setProperty('--ctx-h', `${$('#context-bar').offsetHeight}px`);
  $('#toast').style.setProperty('--ctx-h', `${$('#context-bar').offsetHeight}px`);      // a message stays above the bar (#943)
  vp.requestRender();                      // the floating controls moved: labels keep clear of them (#344)
}).observe($('#context-bar'));
function updateGuide() {
  const state = ed.doc && tool.guidance;
  const text = [revealedLayer, state ? state.step : ''].filter(Boolean).join(' ');
  const visibilityChanged = guide.hidden !== !text;
  const textChanged = step.textContent !== text;
  guide.hidden = !text;
  if (textChanged) { step.textContent = text; step.title = text; }
  finish.hidden = cancel.hidden = !state;
  finish.textContent = state?.does ?? t('Finish');
  finish.disabled = !state || !state.finish;
  cancel.disabled = !state || !state.cancel;
  // Update projection before the next click if the guide changed the canvas size.
  if (visibilityChanged || textChanged) vp.resize();
}
function drawingAction(key: 'Enter' | 'Escape') {
  tool.key(new KeyboardEvent('keydown', { key }));
  updateGuide();
}
finish.onclick = () => drawingAction('Enter');
cancel.onclick = () => drawingAction('Escape');
$('#tool-options').addEventListener('change', updateGuide);
barFieldKeys($('#tool-options'));
mountFieldStepping(ed, [$('#panel'), $('#tool-options')]);      // #334

let home: ReturnType<typeof mountHome> | undefined;      // made further down, before the first house is opened
let autoSave: ReturnType<typeof mountAutoSave> | undefined;      // the same (#806)
function status(): void {
  contextMenu?.sync();
  canvasKeys?.label();
  selectionBar.render();
  updateGuide();
  const hint = $('#hint'), note = currentToolNote();
  hint.textContent = note?.tool === tool.name ? note.text : vp.roof && tool.name === 'select' ? t('Click a roof, dormer or roof window to select it. The Roof tool{key} adds and drags.', { key: inBrackets('tool:roof') }) : vp.mode === 'plan' && tool.name === 'select'
    ? emptyDragSelects() ? t('Click to select, then drag to move · drag empty paper to select several · Space-drag pans · Shift: along an axis, or add · Alt: no snapping · {mod}: copy · floors: double-click or the name tag', { mod: written('Mod') })
      : t('Click to select, then drag to move · drag anything else to pan · Shift: along an axis · Alt: no snapping · {mod}: copy · Shift-drag selects a box · floors: double-click or the name tag', { mod: written('Mod') })
    : tool.hint + t(' Space-drag pans.');
  hint.title = hint.textContent;
  $('#context-bar').dataset.tool = tool.name;
  const s = ed.selection;
  const said = s && ed.doc && tool.name === 'select' ? describe(ed, s) : null;
  $('#ctx-sel').textContent = said && ed.selected.length > 1 ? selectionBar.summary() : said ? [said.title, said.where].filter(Boolean).join(' · ') : '';
  const eng = $('#engine');
  eng.textContent = ed.engine;
  eng.className = ed.engine.includes('(page)') ? 'warn' : '';
  eng.title = ed.engine.includes('(page)') ? t('no build worker: building on the page, which pauses it while a house builds') : t('the build (ms), the floors that changed, showing them (ms)');
  const file = $('#file');
  file.textContent = ed.source ? `${ed.source.lost ? t('Not connected to its file') : sourceLabel(ed.source.label)}${ed.dirty ? ' •' : ''}` : '';
  // #581: where the house lives is said once, by its name (home-ui.ts)
  file.classList.toggle('said-above', !!ed.source);
  home?.status();
  const saveBtn = $('#save') as HTMLButtonElement;
  saveBtn.classList.toggle('primary', !!ed.doc && (ed.dirty || ed.altDirty));
  saveBtn.hidden = !ed.doc;
  if (keepsHouses) saveBtn.title = ed.source && !keepsHere(ed.source) ? t('Save') : t('Save in this browser');
  // said in the editor's language; the parser's own words stay in the tooltip (#703)
  if (ed.error) {
    hint.textContent = ed.unread ? t('A file the house uses is missing: {file}', { file: ed.unread }) : houseProblem(ed.source?.label || ed.source?.name || '', ed.error).text[0]!;
    hint.title = ed.error;
    hint.className = 'error';
  }
  else hint.className = note?.tool === tool.name ? note.kind : '';
  ($('#delete') as HTMLButtonElement).disabled = !ed.selection;
  ($('#undo') as HTMLButtonElement).disabled = !ed.history.canUndo || !!ed.alternative;
  ($('#redo') as HTMLButtonElement).disabled = !ed.history.canRedo || !!ed.alternative;
  document.title = `${ed.dirty || ed.altDirty ? '• ' : ''}${ed.raw?.house ?? 'home-studio'} — home-studio`;
  // The start screen: no tools, no view controls until there is a house.
  $('#empty').classList.toggle('hidden', !!ed.doc);
  document.body.classList.toggle('no-house', !ed.doc);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#tools [data-tool]')) b.disabled = !ed.doc || (!!ed.alternative && b.dataset.tool !== 'select');
}
// #482: the canvas from the keyboard, and the selection said aloud (canvas-keys.ts)
const canvasKeys = mountCanvasKeys(ed, {
  ready: () => tool.name === 'select' && !downAt && !render.active && !tool.guidance && !typeLength(ed).isOpen,
  busy: () => !!downAt?.dragging,
  openProperties: () => panel.setTab('properties'),
});
// #332: the canvas context menu (right click, Menu key, the tool bar's "more"); #345: room isolation
mountRoomView(ed, { goToFloor: (i) => goToFloor(i), setLayer, setSurroundings });
const contextMenu: ContextMenu = mountContextMenu(ed, {
  ready: () => tool.name === 'select' && !downAt && !spaceHeld && !render.active && !tool.guidance && !typeLength(ed).isOpen,
  tool: () => tool.name,
  thingAt: (ev) => (tools.select as SelectTool).thingAt(ev),
  duplicate: () => void clipboardKey('d'),
  turn: (deg) => (tools.select as SelectTool).turnSelected(deg),
  remove: removeSelection,
  fit: fitView,
  fitSelection: () => void fitSelection(),
  canPaste: () => !!clip,
  paste: (at) => { if (at) hovered = at; clipboardKey('v'); },
  measure: () => setTool('measure'),
  automate: () => render.automateSelected(),
  properties: () => panel.setTab('properties'),
  mergeRoom: () => {
    const s = ed.selection, room: any = s?.kind === 'room' ? ed.doc?.get(s.path) : null;
    if (room) mergeWith(ed, String(ed.raw.floors[Number(s!.path[1])].id), String(room.key));
  },
  splitRoom: () => setTool('room-split'),
  addOpening: (kind, at) => (tools.openings as OpeningTool).addAt(kind, at),
  selectionAction: (name) => selectionBar.run(name),
  // what the entries would do, previewed on hover (#340)
  turned: (deg) => (tools.select as SelectTool).turnedCommands(deg),
  deletion: () => deletionDraft(ed, () => (tool instanceof SelectTool && tool.selected.length ? tool.deletedCommands() : [])),
  pasted: (at) => (clip && !vp.roof ? pasteCommands(ed, clip, pasteTo(at ?? hovered)) : null),
});
selectionBar.menuAt = (from) => contextMenu.openAt(from);
// the command palette (#217): the same box as Find
const drawingNow = () => !!downAt || !!tool.guidance?.cancel;
useCommands({
  ed,
  list: () => commandList({ ed, tool: () => tool.name, setSite, setRoof: () => setRoof(), setFloor, setTool, setView, busy: drawingNow, toFloor, fit: () => fitKey(), fitHouse: () => fitHouse(), zoomBy: (f) => keyPane().zoomBy(f), clipboard: clipboardKey,
    canPaste: () => !!clip && !vp.roof, showMissing: () => openHouseSettings('missing'), shoppingList: () => void showQuantities('shopping'), automations: () => render.automate(), context: contextMenu, selectionBar }),
  busy: drawingNow,
  leaveRender: () => render.leave(),
  opened: (redraw) => void renovationReady().then(redraw),
});
onToolNote(() => status());
ed.on((what) => {
  if (what === 'model') { keepShownFloor(); renderFloors(); showRooms(); }
  if (what === 'doc' && !ed.house) showRooms();
  status();
});

// --- pointer: tools take taps and the drags they want; the camera gets the rest -----------------
// One gesture at a time, owned by the tool that was active at the press. Escape, blur, lost capture,
// pointercancel, a second touch, a tool, view or floor change all cancel it: no click, no edit.
const canvas = vp.renderer.domElement;
const pen = installPenTouch(canvas);                    // #219: a palm does nothing; after a pen, a finger pans
installPhoneSheet($('main'), ed, vp);                   // #219: the bottom sheet's heights
installPhoneControls(ed, vpEl);                          // #577: one-row option bar, display buttons behind one
let downAt: Gesture<Tool> | null = null;
let taps = 0;            // consecutive taps routed to the tool: a double click needs two
let spaceHeld = false;   // Space-drag pans in every view and tool
let spaceLeft: { controls: typeof vp.controls; left: number } | null = null;
let replaying = false;
let selectedAtPress: string | undefined;
let twist: { owner: MoveTool; second: number; x: number; y: number; angle: number } | null = null;

function releaseTwist(first: number): void {
  if (!twist) return;
  const second = twist.second;
  twist = null;
  for (const id of [first, second]) {
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
}

function cancelPointer(): void {
  const d = downAt;
  taps = 0;
  if (!d) return;
  downAt = null;
  releaseTwist(d.id);
  vp.controls.enabled = true;
  if (d.taken) {
    d.owner.cancel();
    ed.live(null);
    if (canvas.hasPointerCapture(d.id)) canvas.releasePointerCapture(d.id);
  }
}

// #866: Escape during a drag puts all back (every other drag registers in the same list, drag-escape.ts)
dragEscape(() => { if (!downAt) return false; cancelPointer(); return true; });

function holdSpace(on: boolean): void {
  if (on === spaceHeld) return;
  spaceHeld = on;
  vpEl.style.cursor = on ? 'grab' : '';
  if (on) {
    spaceLeft = { controls: vp.controls, left: vp.controls.mouseButtons.LEFT ?? THREE.MOUSE.ROTATE };
    vp.controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
  } else if (spaceLeft) {
    // Controls rebuilt by a view change since have their own defaults.
    if (spaceLeft.controls === vp.controls) vp.controls.mouseButtons.LEFT = spaceLeft.left as THREE.MOUSE;
    spaceLeft = null;
  }
}

// A tap on the drawing can move the bars over it (the tool bar grows with a selection), and the browser then clicks
// what has come under the finger: a press that began on the drawing never presses a button (#503).
let pressedDrawing = false;
window.addEventListener('pointerdown', (ev) => { pressedDrawing = ev.target === canvas; }, true);
window.addEventListener('click', (ev) => {
  if (!pressedDrawing || !ev.detail || ev.target === canvas) return;      // detail 0: the keyboard, or a script
  ev.preventDefault();
  ev.stopImmediatePropagation();
}, true);

/** The press being handled pans the camera, also in 3D. OrbitControls chooses its gesture at pointerdown. */
function oneFingerPans(): void {
  const touches = vp.controls.touches, previous = touches.ONE;
  touches.ONE = THREE.TOUCH.PAN;
  canvas.addEventListener('pointerdown', () => { touches.ONE = previous; }, { once: true });
}

vpEl.addEventListener('pointerdown', (ev) => {
  if (replaying || ev.target !== canvas || !ed.doc || ed.error) return;
  const d = downAt;
  if (d && ev.pointerType === 'touch' && ev.pointerId !== d.id) {
    if (twist) return cancelPointer();
    if (d.touch && !d.dragging && selectedAtPress && d.owner instanceof MoveTool && d.owner.beginTwist(selectedAtPress)) {
      const x = ev.clientX, y = ev.clientY;
      twist = { owner: d.owner, second: ev.pointerId, x, y, angle: Math.atan2(d.y - y, x - d.x) };
      canvas.setPointerCapture(ev.pointerId);
      taps = 0;
      return;
    }
    // A second finger: drop the draft, then let the camera pinch with both fingers.
    cancelPointer();
    if (d.taken && d.touch) {
      replaying = true;
      try {
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: d.id, pointerType: 'touch', isPrimary: true, clientX: d.x, clientY: d.y, button: 0, buttons: 1, bubbles: true }));
      } finally { replaying = false; }
    }
    return;
  }
  // A press with a gesture still open means its release was lost (outside the window, a dialog).
  if (d && ev.pointerType !== 'touch') cancelPointer();
  if (downAt || ev.button !== 0 || !ev.isPrimary || spaceHeld) return;
  const touch = ev.pointerType === 'touch';
  // a pen is about: a finger moves the view, and only taps with Select
  const finger = touch && pen.fingerPans();
  if (finger && !(tool instanceof SelectTool)) return oneFingerPans();
  selectedAtPress = !finger && ed.selection?.kind === 'item' ? ed.selection.uid : undefined;
  const taken = !finger && tool.down(ev);
  downAt = new Gesture(tool, ev.pointerId, ev.clientX, ev.clientY, taken, touch, taken && tool instanceof SelectTool ? HOLD_PX[touch ? 'touch' : 'mouse'] : undefined);
  if (!taken && downAt.touch) {
    if (tool instanceof SelectTool && !finger) {
      const press = downAt, select = tool;
      window.setTimeout(() => {
        if (downAt !== press || press.dragging || tool !== select || ed.error || !select.holdPress(ev)) return;
        // the finger stays down: from here the tool has it, not the camera
        downAt = new Gesture(select, press.id, press.x, press.y, true, true, HOLD_PX.touch);
        taps = 0;
        vp.controls.enabled = false;
        canvas.setPointerCapture(press.id);
      }, LONG_PRESS_MS);
    }
    if (tool instanceof PaintTool) {
      const press = downAt, paint = tool;
      window.setTimeout(() => {
        if (downAt !== press || press.dragging) return;
        cancelPointer();
        paint.sampleAt(ev);
      }, 550);
    }
    if (finger || ['walls', 'rooms', 'dimension', 'measure', 'section', 'hidden', 'mirror-line'].includes(tool.name)) oneFingerPans();
  }
  if (taken) {
    vp.controls.enabled = false;
    canvas.setPointerCapture(ev.pointerId);
  }
}, true);
vpEl.addEventListener('pointermove', (ev) => {
  if (!ed.doc || ed.error || ev.target !== canvas) return;
  const p = vp.floorPoint(ev);
  const ground = p && vp.mode === 'plan' && ed.house?.site.terrain ? heightAbove(ed.house.site, p[0], p[1]) : null;   // the terrain's height here (#153)
  $('#coords').textContent = p ? (displayUnits() === 'm' ? `x ${p[0].toFixed(3)}  y ${p[1].toFixed(3)} m` : `x ${showLength(p[0])}  y ${showLength(p[1])}`) + (ground === null ? '' : `  ${t('ground')} ${ground >= 0.005 ? '+' : ground <= -0.005 ? '−' : ''}${showLength(Math.abs(ground))}`) : '';
  const d = downAt;
  if (d && twist) {
    if (ev.pointerId === d.id) d.move(ev.clientX, ev.clientY);
    else if (ev.pointerId === twist.second) { twist.x = ev.clientX; twist.y = ev.clientY; }
    else return;
    const angle = Math.atan2(d.y - twist.y, twist.x - d.x);
    twist.owner.twist((angle - twist.angle) * 180 / Math.PI);
    return;
  }
  if (d && ev.pointerId === d.id) {
    if (ev.pointerType === 'mouse' && !(ev.buttons & 1)) return cancelPointer();     // released unseen
    if (d.move(ev.clientX, ev.clientY) && d.taken) d.owner.drag(ev);
  } else if (!d && ev.pointerType === 'mouse' && !ev.buttons && !spaceHeld) { hovered = ev; tool.hover(ev); }
}, true);
// Alt suspends snapping, Shift keeps to an axis, Ctrl/⌘ copies: show it at once, without waiting for the pointer to move (#211, #360).
let hovered: PointerEvent | null = null;
vpEl.addEventListener('pointerleave', () => {
  hovered = null;
  if (tool instanceof SelectTool) tool.leave(); else tool.pointerLeft();
  if (!downAt && !tool.holdsPreview) ed.live([]);         // what a click would place is only shown under the pointer (#495)
});
for (const type of ['keydown', 'keyup'] as const) window.addEventListener(type, e => {
  if (!['Shift', 'Alt', 'Control', 'Meta'].includes(e.key) || e.repeat || !ed.doc || ed.error) return;
  const now = (at: { clientX: number; clientY: number }) => new PointerEvent('pointermove', { clientX: at.clientX, clientY: at.clientY, pointerType: 'mouse',
    shiftKey: e.shiftKey, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey });
  if (e.key === 'Alt' && (downAt || hovered) && !(e.target as HTMLElement)?.closest?.('input, select, textarea')) e.preventDefault();     // Windows would open the browser's menu
  if (downAt) { if (downAt.taken && downAt.dragging && !twist) downAt.owner.drag(now({ clientX: downAt.x, clientY: downAt.y })); return; }
  if (!hovered || !['paint', 'walls', 'rooms', 'openings', 'place', 'measure', 'dimension', 'section', 'hidden', 'building', 'paths', 'fences', 'railings', 'areas', 'planting', 'terrain', 'parcel'].includes(tool.name)) return;
  tool.hover(now(hovered));
});
vpEl.addEventListener('pointerup', (ev) => {
  const d = downAt;
  if (twist && d && (ev.pointerId === d.id || ev.pointerId === twist.second)) {
    const owner = twist.owner;
    downAt = null;
    releaseTwist(d.id);
    vp.controls.enabled = true;
    owner.up(ev, true);
    return ed.live(null);
  }
  if (!d || ev.pointerId !== d.id) return;
  downAt = null;
  releaseTwist(d.id);
  vp.controls.enabled = true;
  const release = d.release(ev.clientX, ev.clientY);
  taps = release === 'tap' && d.owner === tool ? taps + 1 : 0;
  // back where it started: nothing changes; but a freehand sketch (#92) may close where it began
  const loop = release === 'abort' && d.taken && d.owner.sketching;
  if (release === 'abort' && !loop) { d.owner.cancel(); return ed.live(null); }
  if (!d.taken) { if (release === 'tap') d.owner.click(ev); return; }
  if (release === 'drop' || loop) d.owner.drag(ev);
  d.owner.up(ev, release === 'drop' || loop);
  ed.live(null);           // refused or back where it was: as before; else the change itself is being built
}, true);
for (const event of ['pointercancel', 'lostpointercapture'] as const) {
  canvas.addEventListener(event, ev => { if (downAt?.id === ev.pointerId || twist?.second === ev.pointerId) cancelPointer(); });
}
// Refresh after the tool has handled the gesture, including early returns.
for (const event of ['pointerup', 'dblclick']) {
  window.addEventListener(event, updateGuide);
}
window.addEventListener('blur', () => { cancelPointer(); holdSpace(false); });
canvas.addEventListener('dblclick', ev => {
  // Only a double tap the tool saw as two taps ends a chain; never after a drag or a cancel.
  const two = taps >= 2;
  taps = 0;
  if (two && !ed.error) tool.dblclick(ev);
});
vpEl.addEventListener('contextmenu', (ev) => ev.preventDefault());

installPaletteDrop(ed);   // a dropped .csv/.json/.ase/.gpl becomes a palette of the open house (#205)

// A furniture card dragged from the library onto the view: placed where it is dropped (snapped as a click).
vpEl.addEventListener('dragover', (ev) => {
  if (!ed.doc || ed.error || !ev.dataTransfer?.types.includes(DRAG_TYPE)) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'copy';
});
vpEl.addEventListener('drop', (ev) => {
  const type = ev.dataTransfer?.getData(DRAG_TYPE);
  if (!type || !ed.doc || ed.error) return;
  ev.preventDefault();
  place.choose(type);
  setTool('place');
  place.click(ev as unknown as PointerEvent);
});

ownModels(ed, vpEl, (model, at) => { if (!at && replaceWithFile(ed, model)) return; place.chooseFile(model); setTool('place'); place.showAt(at); });      // a model file of one's own (#343, #990)

/** H and C: the row's button; where it does nothing (the walls of a whole house) the key says why. */
function pressRow(id: 'whole' | 'site'): void {
  const b = $<HTMLButtonElement>(`#${id}`), why = show!.row(id === 'whole' ? 'whole' : 'below');
  if (!b.disabled) b.click(); else if ((vp.mode === 'floor' || (id === 'whole' && splitOpen())) && ed.doc) ed.toast(t(why.why!) + '.');
}
// --- keys: the table in shortcuts.ts names them; run() does them --------------------------------------
function run(id: string, e?: KeyboardEvent): void {
  const [kind, arg] = id.split(':');
  if (kind === 'tool') return setTool(arg);
  if (kind === 'view') { split.close(); return setView(arg as ViewMode); }
  if (id === 'site') return setSite();
  if (id === 'whole') return pressRow('whole');
  if (id === 'fit') return fitKey();
  if (id === 'fit-selection') return void fitSelection(split.keyed ?? vp);
  if (kind === 'sel') return selectionBar.run(arg);
  if (id === 'help') return toggleHelp();
  if (id === 'look:back' || id === 'look:forward') return lookStep(id === 'look:back' ? -1 : 1);
  if (id === 'furniture') return openFurniture();
  if (id === 'view-back' || id === 'view-forward') return cameraBack.step(id === 'view-back' ? -1 : 1);
  if (id === 'surroundings') return pressRow('site');
  if (id === 'zoom-in') return keyPane().zoomBy(1.25);
  if (id === 'zoom-out') return keyPane().zoomBy(1 / 1.25);
  if (id === 'task') {
    const b = document.querySelector<HTMLButtonElement>('#tasks-button:not([hidden])');
    if (!b) return;
    const drawer = document.querySelector('#tasks-drawer');
    if (!drawer || drawer.classList.contains('hidden')) b.click();
    e?.preventDefault();
    setTimeout(() => document.querySelector<HTMLInputElement>('#task-title')?.focus(), 0);
  }
}

// --- camera keys (#23): WASD and the arrows pan, Q and E orbit, held keys keep moving -------------------
// Side by side they move the pane used last (#851), as F, Home, + and - do
const keyPane = (): CameraPane => split.keyed ?? vp;
const fitKey = () => { if (split.keyed) split.keyed.fit(); else fitView(); };
const fitHouse = () => { if (split.keyed) split.keyed.fit(true); else vp.frame(vp.site ? undefined : vp.modelBox()); };
const PAN_KEYS: Record<string, [number, number]> = {
  w: [0, 1], arrowup: [0, 1], s: [0, -1], arrowdown: [0, -1],
  a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0],
};
const ORBIT_KEYS: Record<string, number> = { q: 1, e: -1 };
const held = new Map<string, number>();      // key → when it went down
let fast = false, camFrame = 0, camLast = 0;
function camLoop(now: number): void {
  if (!held.size) { camFrame = 0; return; }
  const dt = Math.min(0.05, camLast ? (now - camLast) / 1000 : 0.016);
  camLast = now;
  let x = 0, y = 0, turn = 0, ease = 0;
  for (const [k, t0] of held) {
    const e = Math.min(1, (now - t0) / 180);       // a short ease-in
    ease = Math.max(ease, e);
    if (PAN_KEYS[k]) { x += PAN_KEYS[k][0] * e; y += PAN_KEYS[k][1] * e; }
    if (ORBIT_KEYS[k]) turn += ORBIT_KEYS[k] * e;
  }
  // About 40 % of the visible width per second; Shift: three times as fast.
  const pane = keyPane(), step = pane.visibleWidth() * 0.4 * (fast ? 3 : 1) * dt;
  if (x || y) pane.panBy(x * step, y * step);
  if (turn) pane.orbitBy(turn * dt * Math.PI * 0.5 * (fast ? 2 : 1));
  if (ease || held.size) camFrame = requestAnimationFrame(camLoop);
}
function holdCamera(k: string, on: boolean): void {
  if (on) { if (!held.has(k)) held.set(k, performance.now()); }
  else held.delete(k);
  if (held.size && !camFrame) { camLast = 0; camFrame = requestAnimationFrame(camLoop); }
}
window.addEventListener('keyup', e => { fast = e.shiftKey; holdCamera(e.key.toLowerCase(), false); });
window.addEventListener('blur', () => held.clear());

// Tooltips and the tool rail take their keys from the same table, again when one is changed (#349).
mountKeyLabels();
mountDisplayTips($('#display-options'), $('#show-list'));
onKeysChanged(() => { panel.render(); status(); });
$('#help-button').onclick = () => toggleHelp();
$('#open-shortcuts').onclick = () => { showSettings(false); settingsButton.focus(); toggleHelp(true); };
const releaseXray = mountXray({ vp, button: $<HTMLButtonElement>('#xray'), usable: () => !!ed.doc && !ed.error && !render.active,
  busy: () => !!downAt || !!tool.guidance?.cancel });
window.addEventListener('keyup', (e) => {
  if (e.code !== 'Space') return;
  if (spaceHeld) e.preventDefault();
  holdSpace(false);
});
window.addEventListener('keydown', (e) => {
  // a checkbox in the option bar takes only Space: after a click on it the shortcuts still work (#413)
  const ticked = (e.target as HTMLElement)?.matches?.('#tool-options input[type=checkbox], .scan-review input[type=checkbox], .display-list input[type=checkbox]');
  const typing = !ticked && (e.target as HTMLElement)?.closest?.('input, select, textarea');
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (helpOpen()) {
    // The sheet is modal: its key (?) or Esc closes it, nothing else runs.
    if (e.key === 'Escape' || shortcutFor(e)?.id === 'help') { e.preventDefault(); toggleHelp(false); }
    return;
  }
  if (!fileMenu.hidden || (moreTools.getAttribute('aria-expanded') === 'true' && moreTools.parentElement?.contains(document.activeElement))) return;
  if (downAt && !typing) {
    if (['Shift', 'Alt', 'Control', 'Meta'].includes(e.key)) return;      // they change the drag, never end it (below)
    if (mod || e.key === 'Delete' || e.key === 'Backspace' || k === 'r') cancelPointer();
  }
  // a key can be sent to the window itself, which is no node (#790)
  if (e.target instanceof Node && guide.contains(e.target) && (e.key === 'Enter' || e.code === 'Space')) return;
  if (e.code === 'Space' && ticked) return;
  if (e.code === 'Space' && !typing && !mod) {
    // Hold Space and drag to pan, in every view and tool; it never draws (or presses a focused button).
    e.preventDefault();
    if (!e.repeat) holdSpace(true);
    return;
  }
  if (mod && k === 's') { e.preventDefault(); void save(e.shiftKey); return; }
  if (mod && k === 'o') { e.preventDefault(); void openFile(); return; }
  if (typing) { if (e.key === 'Escape') escapeFind(e); return; }
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? ed.redo() : ed.undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); ed.redo(); return; }
  if (mod && 'cvd'.includes(k) && !e.shiftKey && !e.altKey && ed.doc && !ed.error && clipboardKey(k)) { e.preventDefault(); return; }
  // a key of the user's own with Ctrl, Cmd or Alt (#349); the table has none
  if (mod || e.altKey) {
    const s = shortcutFor(e);
    if (s) { e.preventDefault(); run(s.id, e); return; }
    if (mod) return;
  }
  // Enter presses a focused button; it is the tool's only when nothing else has the focus
  if (!(e.key === 'Enter' && (e.target as HTMLElement)?.closest?.('button, a, summary, [role=button], [role=tab]')) && tool.key(e)) { updateGuide(); e.preventDefault(); return; }
  if (PAN_KEYS[k] || (ORBIT_KEYS[k] && (split.keyed || vp.mode !== 'plan'))) {
    e.preventDefault();
    fast = e.shiftKey;
    if (ed.doc && !e.repeat) holdCamera(k, true);
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelection(); return; }
  if (e.key === 'Escape') { if (escapeFind(e) || replaceEscape(ed)) return; if (!ed.selection) exitRoom(ed); else ed.select(null); return; }
  if ((e.key === 'PageUp' || e.key === 'PageDown') && manyBuildings(vp.floors)) {      // inside the building (#598)
    const to = stepLevel(vp.floors, { site: vp.site, roof: vp.roof, floor: vp.floor, roofBuilding: vp.roofBuilding },
      e.key === 'PageUp' ? 1 : -1, !!onScreen()?.roofLevel);
    if (to?.to === 'floor') setFloor(to.floor); else if (to?.to === 'roof') setRoof(to.building); else if (to) setSite();
    return;
  }
  if (e.key === 'PageUp') { if (!vp.site && vp.floor === vp.floors.length - 1 && onScreen()?.roofLevel) setRoof(); else setFloor(vp.site ? vp.floors.length - 1 : vp.floor + 1); return; }
  if (e.key === 'PageDown') { if (vp.roof) setFloor(vp.floor); else if (!vp.site && vp.floor === 0) setSite(); else setFloor(vp.floor - 1); return; }
  if (e.key === 'Home') return fitHouse();
  if ((k === 'r' || k === 'x') && ed.selected.length > 1) return ed.toast(k === 'r' ? t('Turn several pieces of furniture with the Select tool{key}, then press R.', { key: inBrackets('tool:select') }) : t('Select one door to flip it.'));
  if (k === 'x' && selectedDoor(ed)) { flipDoor(ed, e.shiftKey ? 'swing' : 'hinge'); return; }
  if (k === 'r') {
    if (turnRoof(ed, e.shiftKey ? -90 : 90)) return;
    const s = ed.selection;
    if (s?.kind === 'item' && s.uid) ed.edit((d) => applyCommands(d, [{op: 'turn', id: s.uid!, deg: e.shiftKey ? -90 : 90}]));
    return;
  }
  if (barKeyPressed(e)) { e.preventDefault(); return; }
  const s = shortcutFor(e);
  if (s) { e.preventDefault(); run(s.id, e); }
});

// --- files ------------------------------------------------------------------------------------------
async function confirmDiscard(): Promise<boolean> {
  if (ed.altDirty && !await askYes(t('Discard the changes to “{name}”?', { name: ed.editingAlternative! }), t('Discard'), true)) return false;      // #842
  return !ed.dirty || askYes(t('Discard the changes to this house?'), t('Discard'), true);
}

// a host page opens its house as the File menu does (src/ha/panel-host.ts, #409), offering back unsaved edits of it (#662)
(window as any).studio.open = (text: string, source: files.Source): boolean => {
  if (!loadText(text, source)) return false;
  void draftOffer.offer(text, source);
  void missing.check();
  return true;
};
// the house file changed by something else while it is open (#473)
let typing: EventTarget | null = null;       // a field with something typed in it that is not taken yet
addEventListener('input', (e) => { typing = e.target; }, true);
for (const done of ['change', 'focusout']) addEventListener(done, () => { typing = null; }, true);
const underWay = () => drawingNow() || !!document.querySelector('dialog[open]:not(#house-settings)') || (!!typing && typing === document.activeElement);
const disk = watchDisk(ed, $('#work'), () => underWay() || !!ed.alternative || !!ed.designs || !!ed.editing || ed.saving);
let roofWhenBuilt: boolean | 'any view' = false;
ed.on((what) => {
  if (what !== 'model' || !roofWhenBuilt || !ed.house || !vp.floors.length) return;
  const any = roofWhenBuilt === 'any view';
  roofWhenBuilt = false;
  if ((any || vp.mode === 'floor') && !vp.site && !vp.roof) setRoof();
});
function loadText(text: string, source: files.Source, view: ViewMode = 'floor', dirty = false, fresh = true): boolean {
  try {
    cancelPointer();
    tool.deactivate();
    tool.activate();
    forgetSiteCamera();
    ed.load(text, source, { dirty });
    perf.mark('house read');
    disk.opened(source, dirty ? null : text);
    looked.reset();
    draftOffer.hide();
    missing.hide();
    guideLayer(ed).clear();
    // Merely opening an example must not overwrite an existing recovery draft.
    $('#restore').classList.add('hidden');
    setFloorDefault();
    setView(view);
    // #744: a house opens whole, walls and roof (the roof level); the choice made in a session (H, Whole walls) holds
    // until another house is opened. A link that names a view, floor or tool shows just that.
    if (fresh) { cutChosen = false; showWithinMode(); }        // the building round the home: the person's own choice, not a view's (#924)
    if (fresh && view === 'floor') {
      setWholeWalls(true);
      roofWhenBuilt = true;               // the roof level needs the built house
    } else if (fresh && split.active) setWholeWalls(true);
    panel.render();
    return true;
  } catch (e) {
    showFileProblem(source.label || source.name, e);
    return false;
  }
}

function setFloorDefault(): void {
  // start on the lowest floor at or above ground
  const floors = ed.raw?.floors ?? [];
  const levels = floors.flatMap((f: any, i: number) => (isRoofLevel(f) ? [] : [{ z: Number(f.z ?? 0), i }]));
  levels.sort((a: any, b: any) => a.z - b.z);
  vp.floor = (levels.find((f: any) => f.z >= -0.01) ?? levels.at(-1))?.i ?? 0;
}

/** A house the person opened: offer its draft back, put it in Open recent (#398) and say what is missing (#305). */
function openHouse(r: { text: string; source: files.Source }, view?: ViewMode, replaces?: string, fresh = true): boolean {
  if (!loadText(r.text, r.source, view, false, fresh)) return false;
  void draftOffer.offer(r.text, r.source);
  void missing.check();
  setTimeout(() => remember(r.source, r.text, replaces), 0);      // drawing the card's picture waits for the house
  return true;
}
function remember(source: files.Source, text: string, replaces?: string): void {
  const picture = planThumb(text);
  if (source.example && picture) rememberExamplePicture(source.example, picture);
  void rememberRecent(source, { picture, replaces, text }).then((id) => { tab.recent(source, id); return recent.fillStart(); }).catch(console.warn);
}
const missing = mountMissing(ed, $('#work'), (r) => openHouse(r));
const draftOffer = mountDraftOffer(ed, $('#work'), (a) => {
  void confirmDiscard().then((ok) => { if (ok && ed.source) void restoreDraft(a, false, ed.source); });
});
const recent = mountRecent({
  confirmDiscard, open: (r, replaces) => openHouse(r, undefined, replaces), toast: (m) => ed.toast(m),
  versions: (r) => void import('./versions.ts').then((m) => m.versionsDialog(ed, openVersion, r)),
}, $('#menu-recent'), $('#start-recent'));
if (inHomeAssistant()) $('.start-lead').hidden = true;      // there the house is kept by Home Assistant, not on this device only
// houses kept in this browser (#714): where files cannot be written
const keptLists = mountKept({ confirmDiscard, open: (r) => openHouse(r), toast: (m) => ed.toast(m), busy: () => !!ed.doc }, $('#menu-kept'), $('#start-kept'));
if (keepsHouses) {
  const item = $('#save-as');
  [...item.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim())!.textContent = t('Download a copy');
  item.title = t('Save a copy of the house as a file on this device');
  $('#save').title = t('Save in this browser');
}

/** A photo, a PDF, some other YAML: said, and nothing is replaced. */
function openIfHouse(r: { text: string; source: files.Source }): void {
  const why = notHouse(r.source.name, r.text);
  if (why) void askCareful(t('The file was not opened'), notHouseWords(r.source.name, why), null, why.error); else openHouse(r);
}
async function openFile(): Promise<void> {
  try {
    const r = await files.openFile(confirmDiscard);
    if (r && 'foreign' in r) await openForeign(r.foreign, true);
    else if (r) openIfHouse(r);
  } catch (e) { showFileProblem('', e); }
}

/** A Live Home 3D project (#504), picked or dropped: an unsaved new house, and what became of the drawing. It is read
 *  and checked before the open house is replaced. */
async function openForeign(file: File, ask = false): Promise<void> {
  if (/\.bmproj$/i.test(file.name) || (/\.json$/i.test(file.name) && (await file.slice(0, 4096).text()).includes('"buildingDocument"'))) return openKitchen(file, ask);
  if (!/\.lhzd$/i.test(file.name)) return openScan(file);
  const { readForeign, foreignReport } = await import('./livehome-open.ts');
  const made = await readForeign(file);
  if (ask && !await confirmDiscard()) return;
  if (!loadText(made.text, { name: 'house.yaml', label: made.name, handle: null, readFile: async (p) => { throw new Error(`no file ${p}`); } }, 'plan', true)) return;
  ed.drafts.update(ed.doc!.toString(), ed.source, ed.base);   // closing the tab keeps it
  foreignReport(made);
}
/** A kitchen planner's project (#1028): into the open house, shown where it fits before anything changes; with no house
 *  open, a new house of its room with the kitchen in it (#1031). */
async function openKitchen(file: File, ask = false): Promise<void> {
  if (file.size > 64 * 1048576) throw new Error(t('{name} is too large for a kitchen planner project.', { name: file.name }));
  if (!ed.doc || ed.error) {
    const { readKitchenHouse, kitchenHouseReport } = await import('./kitchen-room-open.ts'), made = await readKitchenHouse(file);
    if (!made) { ed.toast(t('A kitchen goes into a house: open the house first, then open the kitchen planner file.')); return; }
    if (ask && !await confirmDiscard()) return;
    if (!loadText(made.text, { name: 'house.yaml', label: made.name, handle: null, readFile: async (p) => { throw new Error(`no file ${p}`); } }, 'plan', true)) return;
    ed.drafts.update(ed.doc!.toString(), ed.source, ed.base);
    return kitchenHouseReport(made);
  }
  if (ed.lookOnly()) return;
  const lib = await import('../io/kitchen-planner.ts');
  const kitchen = lib.readPlannerProject(await file.text());
  if (!kitchen.units.length) { ed.toast(t('{name} has no cabinets in it.', { name: file.name })); return; }
  cancelPointer();
  render.leave();
  exitRoom(ed);
  if (vp.site || vp.roof) setFloor(Math.max(0, ed.raw.floors.findIndex((f: any) => !f.building && Math.abs(Number(f.z ?? 0)) < 0.5)));      // the ground floor
  setView('plan');
  ed.select(null);
  kitchenTool.start(lib, kitchen, file.name, vp.floor);
  setTool('kitchen');
}
/** A room scan (#389): with a house open its review beside the house, else a new house of it. */
async function openScan(file: File): Promise<void> {
  const { readScanFile } = await import('./scan-open.ts');
  const scan = await readScanFile(file);
  if (!ed.doc || ed.error) return openScanAsHouse(scan);
  if (ed.lookOnly()) return;
  cancelPointer();
  render.leave();
  exitRoom(ed);
  if (vp.site || vp.roof) setFloor(vp.floor);
  setView('plan');
  ed.select(null);
  scanTool.start(scan);
  setTool('scan');
  panel.render();
  sheetRaise();
}
async function openScanAsHouse(scan: ScanFile, ask = false): Promise<void> {
  const { scanHouse, scanReport } = await import('./scan-open.ts');
  const made = scanHouse(scan);
  if (ask && !await confirmDiscard()) return;
  if (!loadText(made.text, { name: 'house.yaml', label: scan.name, handle: null, readFile: async (p) => { throw new Error(`no file ${p}`); } }, 'plan', true)) return;
  setTool('select');
  ed.drafts.update(ed.doc!.toString(), ed.source, ed.base);   // closing the tab keeps it
  scanReport(scan, made);
}
/** A house file, archive or folder dropped on the page (#807): read and checked before the open house is replaced. */
async function openDropped(d: Dropped): Promise<void> {
  const r = await d.open();
  if (!notHouse(r.source.name, r.text) && !await confirmDiscard()) return;
  openIfHouse(r);
  if (d.others) ed.toast(t('One house at a time: {file}.', { file: d.name }));
}
// before the drawing's own drop (a model file) and the palettes' see the file
document.addEventListener('drop', (ev) => {
  const house = droppedHouse((ev.dataTransfer?.items ?? []) as any);
  const file = house ? null : [...(ev.dataTransfer?.files ?? [])].find((f) => files.FOREIGN_FILE.test(f.name));
  if (!file && !house) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  vpEl.classList.remove('file-over');
  dismissFileProblem();
  if (document.querySelector('dialog[open]')) return;
  void (house ? openDropped(house) : openForeign(file!, true)).catch((e) => showFileProblem((house ?? file!).name, e));
}, true);

// --- the File menu --------------------------------------------------------------------------------
const fileButton = $('#file-button'), fileMenu = $('#file-menu'), historyButton = $('#undo-list-button');
function showFileMenu(open = fileMenu.hidden): void {
  fileMenu.hidden = !open;
  fileButton.setAttribute('aria-expanded', String(open));
  // never taller than what is below it: a short window scrolls the menu (#573)
  if (open) fileMenu.style.maxHeight = `${safeBox().bottom - fileMenu.getBoundingClientRect().top - 8}px`;
  if (open) $('#menu-history-group').hidden = $('#menu-history').hidden = !ed.doc || !!historyButton.offsetWidth;      // a phone's way to History (#757)
  if (open) $('#menu-start').hidden = !ed.doc || inHomeAssistant();
  if (open) { void fillDraftMenu(); void recent.fillMenu(); void keptLists.fillMenu(); (fileMenu.querySelector('button:not([hidden])') as HTMLElement | null)?.focus(); }
}
fileButton.onclick = () => showFileMenu();
// Any choice closes the menu; so do a click elsewhere and Escape.
fileMenu.addEventListener('click', e => { if ((e.target as HTMLElement).closest('button')) showFileMenu(false); });
document.addEventListener('pointerdown', e => { if (!fileMenu.hidden && !(e.target as HTMLElement).closest('.file-wrap')) showFileMenu(false); });
fileMenu.addEventListener('keydown', e => {
  e.stopPropagation();
  const items = [...fileMenu.querySelectorAll<HTMLButtonElement>('button:not([hidden]):not(:disabled)')];
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  if (e.key === 'Escape' || e.key === 'Tab') {
    showFileMenu(false);
    fileButton.focus();
  }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }
});
async function fillDraftMenu(): Promise<void> {
  const el = $('#menu-drafts');
  el.replaceChildren();
  try {
    const drafts = (await files.autosave.list()).filter(a => a.id !== ed.drafts.currentId);
    if (!drafts.length) return;
    el.append(h('hr'), h('div', { class: 'head' }, t('Unsaved drafts')));
    // two and a row for the others, or three: the menu stays without scrolling at 800 px (#757)
    const more = drafts.length > 3 ? h('button', { role: 'menuitem' }, icon('down'), t('{n} more drafts', { n: Math.min(6, drafts.length) - 2 })) : null;
    for (const [i, a] of drafts.slice(0, 6).entries()) {
      const b = h('button', { role: 'menuitem', title: t('Restore this draft') }, icon('file'), h('span', { class: 'menu-label' }, sourceLabel(a.label) || a.name), h('small', {}, new Date(a.time).toLocaleString(lang === 'sv' ? 'sv' : [], { dateStyle: 'short', timeStyle: 'short' })));
      b.onclick = async () => { showFileMenu(false); if (await confirmDiscard()) void restoreDraft(a, false); };
      b.hidden = !!more && i > 1;
      el.append(b);
    }
    if (more) {
      more.onclick = (e) => {
        e.stopPropagation();               // the menu stays open
        const rest = [...el.querySelectorAll<HTMLButtonElement>('button[hidden]')];
        for (const b of rest) b.hidden = false;
        more.remove();
        rest[0]?.focus();
      };
      el.append(more);
    }
  } catch { /* no local storage: no drafts */ }
}
startMyFurniture();              // the person's own furniture and "Create with AI" (#418)
// Home Assistant settings (#31): only where the server offers the connection.
$('#menu-ha').onclick = () => { showSettings(false); settingsButton.focus(); void openHaSettings(); };
mountHaPart(ed, { before: $('#save'), stage: $('#viewport'), menu: $('#menu-ha-house'), save: () => save(), commit: () => panel.commitPending(), look: () => disk.check(), files: () => void missing.check(), settings: openHaSettings });      // #812
$('#menu-designer').onclick = () => { showSettings(false); settingsButton.focus(); void import('./open-designer.ts').then((m) => m.openDesigner(ed)); };
void fetchFeatures().then(r => r.ok ? r.json() : null).then(f => {
  if (f?.ha === true) for (const x of document.querySelectorAll<HTMLElement>('.ha-only')) x.hidden = false;
  // The chat dock (#273), fetched only where the server offers an agent (docs/performance.md, Opening).
  if (f?.agent === true) void import('./agent-panel.ts').then((m) => m.mountAgentPanel(ed, vp, {
    commit: () => panel.commitPending(),
    goTo: (s) => {
      const fi = s.path[0] === 'floors' ? Number(s.path[1]) : vp.floor;   // setFloor also leaves the site view
      if (s.path[0] === 'floors' && (vp.site || fi !== vp.floor)) goToFloor(fi);
      ed.select(s);
      fitSelection();
    },
  }), () => { /* no chat button, as where there is no agent */ });
}).catch(() => {});
$('#menu-new').onclick = () => { fileButton.focus(); void newHouse(); };   // closing the dialog returns focus here
$('#menu-save').onclick = () => void save();
$('#menu-start').onclick = () => { void ed.drafts.flush().then(() => reloadKeeping(tab.forgetOnLeave, () => location.assign(location.pathname))); };
$('#open').onclick = () => void openFile();
$('#open-folder').onclick = async () => {
  if (!await confirmDiscard()) return;
  try {
    const r = files.canPickDir ? await files.openFolder() : await importFolder();
    if (r) openHouse(r);
  } catch (e) { showFileProblem('', e); }
};
$('#open-archive').onclick = async () => {
  if (!await confirmDiscard()) return;
  try {
    const r = await files.openArchive();      // fully checked before the current draft is replaced
    if (r) openHouse(r);
  } catch (e) { showFileProblem('', e, t('Could not open the archive')); }
};
$('#export-archive').onclick = async () => {
  if (!panel.commitPending()) return;
  const source = ed.source, doc = ed.doc;
  if (!source || !doc) return ed.toast(t('Open a house first.'));
  try {
    const text = doc.toString();
    const r = await askExport(source, text, houseName(text));
    if (!r) return;
    files.downloadBytes(r.file, r.bytes);
    if (!r.left.kinds.length) void markCopied(ed, text);      // a copy of the whole house
    const note = exportNote(r);
    ed.toast(t('Exported project archive') + (note ? `. ${note}` : ''));
  } catch (e) { ed.toast(t('Could not export: {n}', { n: (e as Error).message })); }
};
if (!files.canPickDir && !canImportFolder) { $('#open-folder').classList.add('hidden'); $('#start-folder').classList.add('hidden'); }
// Save as project (#398): needs a folder to pick, and Home Assistant keeps its own draft
$('#menu-save-project').hidden = !files.canPickDir || new URLSearchParams(location.search).get('host') === 'ha';
$('#menu-save-project').onclick = () => {
  if (!panel.commitPending()) return;
  saveProjectDialog(ed, {
    moved: (source) => { draftOffer.hide(); missing.hide(); panel.render(); remember(source, ed.doc!.toString()); },
    toast: (m) => ed.toast(m),
  });
};
$('#start-open').onclick = () => void openFile();
$('#start-folder').onclick = () => $('#open-folder').click();

/** `auto`: by itself (auto-save.ts, #806). Then nothing is asked or said, and a save that fails rejects. */
async function save(as = false, overwriteVersion?: string, auto = false): Promise<void> {
  if (!auto && !panel.commitPending()) return;
  if (ed.editing) {          // an alternative is edited: Save keeps it in its own file, never in the house's (#842)
    if (as) return void ed.toast(t('Go back to the house to save it as another file.'));
    if (!auto) await saveEditing(ed);
    return;
  }
  if (!auto && autoSave?.running) {
    const { session } = ed;
    await autoSave.running;
    if (ed.session !== session) return;
  }
  const source = ed.source;
  const doc = ed.fileDoc;       // the house itself, also while building designs are shown (#688)
  if (home!.asks() && (!as || !source?.lost)) return home!.ask();                            // #803, #819
  if (source && keepsHere(source)) {                                                       // #714
    if (as && !canSaveFile) return downloadCopy(ed);
    if (!as) return saveKept(ed, { open: (r) => openHouse(r), combine: (other, base) => disk.ask(other, base) }, auto);
  }
  const keepVersion = beforeSave(as ? null : source, overwriteVersion);      // #424
  const server = serverHandle(source);
  if (server) server.hand = !auto;      // #896
  const first = keepFirst(source, { always: overwriteVersion !== undefined, auto });
  try {
    const outcome = await ed.save(as, (s, text, as) =>
      files.save(s, text, as, { pick: (window as any).showSaveFilePicker?.bind(window), download: files.download, overwriteVersion, replacing: first.replacing }));
    if (outcome === 'written') void keepVersion({ hand: !auto, kept: first.kept, ...(as ? { to: ed.source } : {}) }).then((kept) => {
      if (!kept && !auto && !first.lost) ed.toast(t('Saved, but this version could not be kept in History.'));
    });
    if (outcome === 'written' && ed.source) void repicture(ed.source, planThumb(doc!.toString()), doc!.toString()).catch(console.warn);
    if (source && (outcome === 'written' || outcome === 'downloaded')) void keepUnderlayImages(ed, source, outcome).catch((e) => ed.toast(t('Could not check the house\'s files: {n}', { n: (e as Error).message })));
    // saved under a new file: that is now the one to reopen
    if (source && outcome === 'written' && ed.source && ed.source.handle !== source.handle && source.label !== PRACTICE_LABEL) remember(ed.source, doc!.toString());
    if (outcome === 'written' && !auto) {
      const at = homeOf(ed.source!)!, place = placeWords(at);
      ed.toast(first.lost ? t('Saved to {place}, but what it replaced could not be kept in History.', { place }) : ed.alternative ? t('Saved your house to {place}. “{name}” is only shown and is not in it.', { place, name: ed.alternative })
        : ed.designs ? t('Saved your house to {place}. The designs shown are not in it.', { place })
          : savedWords(at, { moved: ed.source!.home !== source?.home && ed.source !== source, newer: ed.dirty }));
    }
    if (outcome === 'downloaded') ed.toast(t('Download requested. Check your downloads before closing.'));
    if (outcome === 'busy') ed.toast(t('Save already in progress. Try again when it finishes.'));
  } catch (e) {
    if (auto) throw e;
    if (source !== ed.source || doc !== ed.fileDoc) return;
    if (e instanceof files.DiskConflict) ed.leaveDesigns();      // what follows compares and combines the house
    const why = e instanceof files.NotAllowed || (e as Error).name === 'NotAllowedError' ? 'refused' : (e as Error).name === 'NotFoundError' ? 'gone' : null;
    if (!as && why && home!.lose(why, false, files.homeAt(source!))) return home!.ask();       // its file cannot be written now (#803)
    if (!(e instanceof files.DiskConflict) || !source?.handle) return ed.toast((e as Error).message);
    const inHA = source.label === 'Home Assistant';        // the draft kept there (#409)
    const history = await hasHistory(source).catch(() => false);      // #896
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', inHA ? t('Draft changed in Home Assistant') : t('File changed on disk'));
    dialog.append(h('h3', {}, source.name), h('p', {}, inHA ? t('This house changed in Home Assistant (another tab) since you opened or saved it.') : e.message),
      h('p', {}, history ? (inHA ? t('Reload opens the changed draft and keeps what you have here in History. Overwrite replaces the draft and keeps that one in History.')
        : t('Reload opens the changed file and keeps what you have here in History. Overwrite replaces the file and keeps that one in History.'))
        : inHA ? t('Reload discards local edits. Overwrite replaces the changed draft.') : t('Reload discards local edits. Overwrite replaces the changed file.')));
    const action = (label: string, run: () => void) => {
      const button = h('button', {}, label);
      button.onclick = () => {
        dialog.close();
        if (source === ed.source && doc === ed.doc) run();
      };
      dialog.append(button);
    };
    action(t('Cancel'), () => {});
    action(t('Save a copy'), () => void save(true));
    action(inHA ? t('Reload from Home Assistant') : t('Reload from disk'), async () => {
      const before = doc?.toString();
      if (history && !await keepMine(source, before!)) return ed.toast(t('What you have here could not be kept in History, so nothing was reloaded.'));
      await files.readHouse(source.handle!, text => {
        if (source !== ed.source || doc !== ed.doc) return false;
        if (before !== doc?.toString()) {
          ed.toast(t('Reload cancelled because local edits changed.'));
          return false;
        }
        return loadText(text, source);
      }).catch(err => ed.toast(err.message));
    });
    if (!inHA && doc && ed.dirty && files.lastText(source.handle) !== undefined) action(t('Combine…'), () => disk.ask(e.diskText));
    action(t('Overwrite'), () => void save(false, e.diskText));
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }
}
home = mountHome(ed, $('#house-name'), $('#home-line'), $('#work'), {
  save,
  dismissed: () => void missing.check(),
  stopped: () => autoSave?.stopped,
  connected: (source, o) => {
    connectedTo(source, o.changed && !o.asks, o.asks);
    if (o.picked && ed.baseText !== undefined) remember(source, ed.baseText);
    panel.render();
  },
});
home.status();
autoSave = mountAutoSave(ed, $<HTMLInputElement>('#save-automatically'), {
  busy: underWay, save: () => save(false, undefined, true),
  lose: (why, at) => home!.lose(why, false, at), told: () => home!.status(),
  changed: () => void disk.check(),
  otherTab: (other) => void adoptFiles(ed.source!, other).then(() => disk.ask(other.text, ed.baseText)),
});
(window as any).studio.autoSave = autoSave;
/** A draft is on its file: look whether something else changed that meanwhile (disk-watch.ts asks), and what is missing. */
function connectedTo(source: files.Source, changed: boolean, asks = false): void {
  disk.opened(source, null);
  files.markOutside(source);
  if (changed && source.handle && files.lastText(source.handle) === undefined) ed.toast(t('{place} has changed since this draft was made. Save asks before it replaces anything.', { place: placeWords(homeOf(source)!) }));
  else if (!asks) void disk.check();
  void missing.check();
}
$('#save').onclick = () => void save();
$('#save-as').onclick = () => void save(true);
function showVersions(at?: string): void {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  if (!historyButton.contains(document.activeElement)) (historyButton.offsetWidth ? historyButton : fileButton).focus();      // closing the dialog returns focus here
  void import('./versions.ts').then((m) => m.versionsDialog(ed, openVersion, undefined, at));
}
$('#menu-versions').onclick = () => showVersions();
async function openVersion(text: string, source: files.Source): Promise<boolean> {
  if (!await confirmDiscard() || !loadText(text, source, 'plan', true)) return false;
  ed.drafts.update(ed.doc!.toString(), ed.source);      // the copy is unsaved work: closing the tab keeps it
  return true;
}
// Renovation and timeline (#436, #450): the view when the house has an alternative or dates, else a line saying why not,
// under its row in Studies and as Search's reason. Found out when it is asked for: it reads the house's folder.
let renovationAsked = 0;
$('#menu-renovation-why').textContent = t('Not available here');
async function renovationReady(): Promise<boolean> {
  const why = $('#menu-renovation-why'), asked = ++renovationAsked;
  const source = ed.source;
  why.hidden = true;
  why.textContent = t('Not available here');        // until it is known, so that Search never offers it and then takes it back
  if (!ed.doc || !source) return false;
  const [{ hasDates }, { alternativeFiles }] = await Promise.all([import('./renovation-logic.ts'), import('./renovation-source.ts')]);
  const has = hasDates(ed.raw) || (await alternativeFiles(source).catch(() => [])).length > 0;
  if (asked !== renovationAsked) return false;
  why.textContent = has ? '' : source.handle && !source.dir && !source.project?.root && !servedName(source)
    ? t('Renovation view: open the house’s folder to see its design alternatives. This file has no dates of its own.')
    : t('Renovation view: this house has no design alternative or dates yet.');
  return has;
}
$('#menu-renovation').onclick = async () => {
  if (!panel.commitPending() || !ed.doc) return;
  cancelPointer();
  const has = await renovationReady();
  $('#menu-renovation-why').hidden = has || !$('#menu-renovation-why').textContent;
  if (has) studiesOf(ed)?.show(false);
  if (has) void import('./renovation-view.ts').then((m) => m.renovationDialog(ed));
};
$('#menu-alternatives').onclick = () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  openAlternatives(ed);
};
$('#menu-styles').onclick = () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  if (ed.alternative) return ed.toast(t('An alternative is shown. Go back to the house to put a style on it.'), { label: t('Back to the house'), run: () => { ed.leaveAlternative(); openStyles(); } });
  openStyles();
};
$('#menu-measure').onclick = () => {      // a file of its own (docs/performance.md, Opening)
  if (!panel.commitPending()) return;
  const doc = ed.doc;
  import('./measure-panel.ts').then((m) => { if (ed.doc === doc) m.openMeasurePanel(ed, () => panel.commitPending()); }, () => ed.toast(t('This part could not be loaded. Reload the page.')));
};
void canWalk().then((can) => { $('#menu-walk').hidden = !can; if (can) panel.render(); });      // #323
$('#menu-walk').onclick = () => { if (panel.commitPending()) void openWalkLink(ed, inHomeAssistant() ? {} : { connect: () => void openHaSettings() }); };
$('#menu-assets').onclick = () => { if (panel.commitPending()) void showAssets(ed); };
/** Quantities (#795); a row of it selects the room or the things it counts, in the drawing. */
async function showQuantities(part?: 'rooms' | 'shopping'): Promise<void> {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  const { openQuantities } = await import('./quantities-panel.ts');
  openQuantities(ed, { pick: (p) => {
    const floors = ed.stateHouse?.floors ?? [];
    if (p.kind === 'room') {
      const i = floors.findIndex((f) => f.id === p.floor), ri = floors[i]?.rooms.findIndex((r) => r.key === p.key) ?? -1;
      const s = ri >= 0 ? ed.selectionFrom({ src: `${p.floor}.rooms[${ri}]` }) : null;
      if (s) showInHouse(s);
      return;
    }
    const found = countedItems(ed.stateHouse!, p.type, p.floor, p.key);
    // a selection is on one floor: the floor on show when it has any, else the first that does
    const on = found.some((x) => x.floor === ed.floorId) && !vp.site && !vp.roof ? ed.floorId : found[0]?.floor;
    const [first, ...rest] = found.filter((x) => x.floor === on).flatMap((x) => ed.selectionFrom({ uid: x.item.uid }) ?? []);
    if (first) showInHouse(first, rest);
  } }, part);
}
$('#menu-quantities').onclick = () => void showQuantities();
// Garden year (#1014): the chart, its styles and the plant library come with this import()
$('#menu-garden-year').onclick = () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  void import('./garden-year.ts').then(async (m) => { await m.plantsReady(); return m; }).then((m) => m.openGardenYear(ed, { pick: (things) => {
    const [first, ...rest] = things.flatMap((x) => ed.selectionFrom(x.kind === 'planting' ? { src: x.src } : { uid: x.uid }) ?? []);
    if (first) showInHouse(first, rest);
  } }));
};
/** Go to where an element is (its floor, the site or the roof), select and frame it. */
function showInHouse(s: Selection, others: Selection[] = []): void {
  if (s.path[0] === 'site') setSite(); else if (s.path[0] === 'floors') goToFloor(Number(s.path[1])); else setRoof();
  setTool('select');
  ed.select(s, others);
  fitSelection();
}
// --- back and forward through what has been looked at (#316): never the undo history ---------------------
const looked = new LookHistory();
const isThere = (id: string) => !!ed.doc && !!resolve(ed.raw, id, (uid) => !!ed.doc!.findItem(uid));
function lookStep(dir: -1 | 1): void {
  const step = ed.doc ? looked.peek(dir, !!ed.selection, isThere) : null;
  if (!step) return;
  const place = resolve(ed.raw, step.id, (uid) => !!ed.doc!.findItem(uid))!;
  const s = ed.selectionFrom(place);
  if (!s) return;
  looked.take(step, s.path);
  const e = elements(ed)?.els.find((x) => elementRef(ed.doc!, x) === refOf(s));
  if (e) showOne(ed, e); else showInHouse(s);
}
function lookButtons(): void {
  for (const [sel, dir] of [['#look-back', -1], ['#look-forward', 1]] as const) $<HTMLButtonElement>(sel).disabled = !ed.doc || !looked.peek(dir, !!ed.selection, isThere);
}
let lookQueued = false;
ed.on((what) => {
  if ((what !== 'selection' && what !== 'model') || lookQueued) return;
  lookQueued = true;
  // after the whole change: a delete clears the selection only after the model says it changed
  queueMicrotask(() => {
    lookQueued = false;
    const s = ed.selection;
    if (ed.doc && tool.name !== 'place') {
      if (!s) looked.look(null);
      else if (ed.selected.length === 1) looked.look({ id: identify(ed.raw, s), path: s.path });
    }
    lookButtons();
  });
});
$('#look-back').onclick = () => lookStep(-1);
$('#look-forward').onclick = () => lookStep(1);
lookButtons();
$('#changes').onclick = () => {
  cancelPointer();
  showChanges(ed, showInHouse);
};
$('#undo').onclick = () => ed.undo();
$('#redo').onclick = () => ed.redo();
// #583: a jump of many steps puts a half made drawing to rest first; a tool that works on one thing gives way
const historyList = mountHistoryList(ed, {
  settle: () => {
    cancelPointer();
    if (tool.name === 'wall-edit' || tool.name === 'room-split') return setTool('select');
    tool.deactivate();
    tool.activate();
    updateGuide();
  },
  version: showVersions,
});
$('#menu-history').onclick = () => historyList.open(fileButton);
($('#grid-step') as HTMLSelectElement).onchange = (e) => { ed.gridStep = parseFloat((e.target as HTMLSelectElement).value); vp.gridStep = ed.gridStep; vp.requestRender(); };
$('#grid-step').dispatchEvent(new Event('change'));      // the usual step of the chosen units

const exampleNames: string[] = [];
const exampleLabel = (n: string) => n.replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase());
async function openExample(n: string): Promise<void> {
  if (!await confirmDiscard()) return;
  try {
    openHouse(await files.openExample(n));
  } catch (e) { showFileProblem(n, e); }
}
void files.listExamples().then((list) => {
  exampleNames.push(...list);
  $('#examples').hidden = $('#examples-head').hidden = !list.length;
  $('#start-examples').hidden = $('#start-examples-head').hidden = !list.length;
  for (const n of list) {
    const b = h('button', { role: 'menuitem', 'data-example': n }, icon('house'), h('span', { class: 'menu-label' }, exampleLabel(n)));
    b.onclick = () => void openExample(n);
    $('#examples').append(b);
    const c = h('button', { 'data-example': n }, exampleLabel(n));
    c.onclick = () => void openExample(n);
    $('#start-examples').append(c);
    examplePicture(n, c, firstHouse);
  }
});

const emptyHouse = (name: string) => `# A new house. Metres; x east, y north, origin at the south-west corner.
house: ${flowString(name)}
defaults: {outer_wall: 0.3, wall: 0.12}
site: {ground: grass, grade: -0.3, plot: [-12, -10, 12, 10]}
floors:
  - id: ground
    name: ${t('Ground floor')}
    z: 0
`;
const unsaved = () => ({ name: 'house.yaml', label: 'new house', handle: null, readFile: async (p: string): Promise<Uint8Array> => { throw new Error(`no file ${p}`); } });
/** An empty house or one from a template (#425). Unsaved changes are asked about when it is to be replaced. */
async function newHouse(): Promise<void> {
  const { newHouseDialog } = await import('./new-house.ts');
  newHouseDialog(emptyHouse, async (text, template) => {
    if (!await confirmDiscard() || !loadText(text, unsaved(), 'plan', template)) return false;
    if (template) ed.drafts.update(ed.doc!.toString(), ed.source, ed.base);   // the answers are work: closing the tab keeps them
    // a flat can stand in the building it is in (#917): offered once, in a line that goes by itself
    if (template && nextSteps(ed.raw).includes('building')) ed.toast(t('Your home can stand in the apartment house it is in.'), { label: t('Put it in its building…'), run: () => openHomeBuilding(ed) });
    return true;
  });
}
$('#new-house').onclick = () => void newHouse();
// a new house with a picture of the plan under it (#715): nothing is made until a file is chosen
$('#start-plan').onclick = () => startFromPlan(async (file, picked) => {
  if (!loadText(emptyHouse(t('New house')), unsaved(), 'plan')) return;
  setTool('underlay');
  await underlay.add(file, picked);
});

window.addEventListener('pagehide', () => void ed.drafts.flush());
document.addEventListener('visibilitychange', () => { if (document.hidden) void ed.drafts.flush(); });
// the draft is written while the page is still here: at pagehide it is too late for the last edit (#821)
window.addEventListener('beforeunload', (e) => { void ed.drafts.flush(); if (ed.dirty || ed.altDirty) e.preventDefault(); });

initViews({ ed, vp, setView, setFloor, setSite, setWholeWalls });
const historyFlash = new HistoryFlash(ed, { goTo: goToLevel, frame: (box) => vp.frame(box),     // #339
  roofElsewhere: (src) => {
    const house = docHouse(ed), i = roofIndexOfSrc(src), of = house && i !== null ? roofBuildings(house)?.get(i) : undefined;
    return of === undefined || (vp.roof && of === vp.roofBuilding) ? undefined : `roof:${of ?? ''}`;
  } });
mountNorthNeedle(ed);          // #603
const cameraBack = mountCameraBack(ed, $<HTMLButtonElement>('#camera-back'), $<HTMLButtonElement>('#camera-forward'),     // #347
  { setView, goTo: goToLevel, rendering: () => render.active });
Object.assign((window as any).studio, { historyFlash, cameraBack });
mountAlternatives(ed, $('#work'), {        // #388
  /** before one is drawn: what is half done is put to rest. Render stays and shows the alternative (#820) */
  ready: () => { cancelPointer(); exitRoom(ed); setTool('select'); },
  house: () => panel.setTab('house'),
  point: (c, was, is) => historyFlash.point(c, was, is),
  redraw: () => panel.render(),
  designs: (building) => showDesignsOf(building),
});
const showDesignsOf = (building: string) => openDesigns(ed, building, () => { setSite(); panel.setTab('house'); });
mountDesigns(ed, $('#work'), {             // #688
  ready: () => { cancelPointer(); exitRoom(ed); setTool('select'); },
  redraw: () => panel.render(),
  open: showDesignsOf,
});
mountPlotHouses(ed, {                      // the houses on the plot and those being tried (#746, #748)
  setSite, setView, setTool, redraw: () => panel.render(), redrawPlan: showRooms,
  addBuilding: () => { setSite(); setTool('building'); },
});
placeGuideView(ed).setFloor = setFloor;    // "Place devices" (#420) shows the floor a device is suggested on
mountFirstRoomCard(ed);                    // "Add your first room" on an empty floor (#402)
mountLesson({ ed, setTool, setView, furniture: openFurniture,
  open: async (text, label) => await confirmDiscard() && loadText(text, { name: 'practice.yaml', label, handle: null, readFile: async (p) => { throw new Error(`no file ${p}`); } }, 'plan') });
mountStudies({ ed, toFloor, setSite, setView, setTool, busy: drawingNow, realistic });   // sun, light, sound, runoff … in one list (#756)
mountHouseCheck(ed, $('#studies-button'), { show: (s) => showInHouse(s), section: (id) => openSection(going, id) });      // #827, #868
Object.assign((window as any).studio, { setView, setFloor, setSite, fitSelection });   // the annotations (#314) show their target

// --- start: ?example=<name>, else offer the autosaved working copy -------------------------------
setTool('select');
setView('floor');
status();
const params = new URLSearchParams(location.search);
const startExample = params.get('example');
const requestedView = params.get('view');
// ?view=outside (an old link) is the site level: the whole house and garden
const initialView: ViewMode = requestedView === 'plan' ? 'plan' : 'floor';
const initialSite = requestedView === 'outside';
const browserDrafts = mountDrafts({ restore: (a, relink) => restoreDraft(a, relink), busy: () => !!ed.doc, toast: (m) => ed.toast(m) }, $('#restore'));
// in Home Assistant the draft kept there opens; browser drafts stay in the File menu, and are offered on the start
// card only when Home Assistant has no house (src/ha/panel-host.ts, #646)
(window as any).studio.missingFiles = () => missing.check();      // a file did not come from Home Assistant (#813)
(window as any).studio.showDrafts = () => browserDrafts.show();
const tab = mountTabHouse(ed, {
  open: (r, dirty) => {
    if (!(dirty || r.source.lost ? loadText(r.text, r.source, undefined, dirty, false) : openHouse(r, undefined, undefined, false))) return false;
    if (r.source.lost) missing.hide();
    return true;
  },
  restore: (a, own, into) => restoreDraft(a, false, into, { own }),
  example: files.openExample,
  place: () => { const alt = shownFile(ed); return { view: vp.mode === 'plan' ? 'plan' : 'floor', level: vp.site ? 'site' : vp.roof ? 'roof' : ed.floorIndex, whole: vp.wholeWalls, ...(alt ? { alt: baseHash(alt) } : {}) }; },
  goTo: ({ view, level, whole, alt }) => {
    setView(view ?? 'floor');
    setWholeWalls(whole ?? true);
    if (typeof level === 'number' && level < ed.raw.floors.length && level !== roofLevelIndex(ed.raw)) vp.floor = level;
    roofWhenBuilt = level === 'roof' ? 'any view' : false;
    if (level === 'site') setSite();
    const named = startExample && params.get('tool');
    if (named) setTool(named);
    panel.render();
    if (alt) void showAgain(ed, (file) => baseHash(file) === alt);
  },
  failed: (name, e) => { showFileProblem(name, e); void browserDrafts.show(); },
  gaveUp: () => {
    showFileProblem('', new Told(t('The house that was open here failed to open twice in a row, so this is the start page.'), t('Open it again from the lists here. Unsaved changes are under Unsaved drafts.')), t('The house was not opened again'));
    void browserDrafts.show();
  },
});
// a house is on its way: no start page flashing by before it (#826), but never an empty page for long
if (tab.coming || startExample) document.body.classList.add('house-coming');
const noneYet = () => document.body.classList.remove('house-coming');
setTimeout(noneYet, 2000);
const firstHouse = tab.start().then((came) => { if (!came) return startFresh(); });
firstHouse.then(noneYet, noneYet);
function startFresh(): Promise<void> | void {
if (startExample) {
  return files.openExample(startExample).then((r) => {
    perf.mark('house file here');
    if (!openHouse(r, initialView, undefined, !requestedView && !params.get('floor') && !params.get('tool'))) return;
    const fl = params.get('floor');
    if (fl) {
      const index = ed.raw.floors.findIndex((f: any) => f.id === fl);
      const n = index >= 0 ? index : Number(fl);
      if (Number.isInteger(n) && n >= 0 && n < ed.raw.floors.length && n !== roofLevelIndex(ed.raw)) vp.floor = n;
      panel.render();
    }
    if (initialSite) setSite();
    const t = params.get('tool');
    if (t) setTool(t);
  }).catch((e) => showFileProblem(startExample, e));
} else if (params.get('host') !== 'ha') void browserDrafts.show();
}

/** Open an autosaved draft on the file it started from, so that Save writes there (#398, #818): the browser is asked for
 *  it on this click. `into`: that file, already open. `relink`: pick its folder. Without its file it opens all the same.
 *  `back`: the page was loaded again (#821), so nothing is asked; `own`: this tab goes on with that draft. */
async function restoreDraft(a: files.Autosave, relink: boolean, into?: files.Source, back?: { own: boolean }): Promise<boolean> {
  try {
    if (!into && a.kept) into = (await openKept(a.kept))?.source;      // it belongs to that house (#714)
    into ??= await archiveOfDraft(a);                                  // it came in an archive and lives nowhere yet (#819)
    const served = !into && !relink ? await servedDraft(a, files.openExample) : null;      // a house of the local server (#804)
    into ??= served ?? undefined;
    if (into?.kept && a.base) into.kept.seen = a.base;                 // saved since in another tab: Save asks
    const from = into || inHomeAssistant() ? null : relink ? await pickHome(a) : await findHome(a, !back);
    if (from === 'cancelled') return false;
    if (from && 'opened' in from) into = from.opened.source;
    const lost = from && 'lost' in from ? from : null;
    if (back && into) {      // saved just before the page went: the draft is only not cleared yet
      const now = into.handle ? await into.handle.getFile().then((f) => f.text()).catch(() => null) : null;
      if (now === a.text) {
        files.startedFrom(into.handle!, baseHash(now), now);
        await files.autosave.clear(a.id);
        return openHouse({ text: now, source: into }, undefined, undefined, false);
      }
    }
    const readFile = into ? into.readFile : from && 'readFile' in from ? from.readFile : async (p: string) => { throw new Error(t('Missing model {p}. Restore with folder to link assets.', { p })); };
    const project = a.projectId ? { id: a.projectId, name: a.label || a.name, house: a.house ?? a.name } : undefined;
    cancelPointer();
    tool.deactivate();
    tool.activate();
    const source: files.Source = into ?? { name: a.name, label: a.label || a.name, handle: null, readFile, project, ...(lost ? { home: lost.home, lost: lost.lost } : a.home?.kind === 'browser' ? { home: a.home } : {}) };
    // what the draft started from is what a save compares with, not what the file holds by now
    const same = !source.handle || files.startedFrom(source.handle, a.base, a.baseText);
    const changed = served ? !same : !!from && 'exact' in from && !from.exact;
    await restoreHeld(source, a.files);      // pictures and models that were in no folder yet (#709)
    ed.load(a.text, source, { dirty: true, draftId: back?.own === false ? undefined : a.id, base: a.base, baseText: a.baseText });
    if (back?.own === false) ed.drafts.update(ed.doc!.toString(), source, a.base, a.baseText);      // a copy of a tab: a draft of its own
    ed.drafts.restored(Object.keys(a.files ?? {}));
    if (source.archive) void ed.drafts.hold(ed.doc!.toString(), source, a.base, a.baseText);
    draftOffer.hide();
    guideLayer(ed).clear();
    $('#restore').classList.add('hidden');
    setFloorDefault();
    panel.render();
    const saved = source.handle && (files.lastText(source.handle) ?? a.baseText);
    if (saved) remember(source, saved);
    if (source.lost) missing.hide(); else connectedTo(source, changed);      // one card at a time: home-ui.ts has the first
    return true;
  } catch (e) { ed.toast(String(e)); return false; }
}

$('#export-drawing').onclick = async () => {
  if (!ed.ready || !ed.house) return ed.toast(t('Open a valid house and wait for it to build.'));
  const { drawingDialog } = await import('./drawing-export.ts');
  fileButton.focus();      // the menu item is hidden by now: closing the dialog returns focus here
  drawingDialog(ed.house, ed.floorId, ed.raw, ed.source);
};
$('#menu-sheets').onclick = async () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  const { sheetsDialog } = await import('./sheet-layout.ts');
  fileButton.focus();      // the menu item is hidden by now: closing the dialog returns focus here
  sheetsDialog(ed);
};
$('#export-drawing-set').onclick = async () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  const { drawingSetDialog } = await import('./drawing-set-export.ts');
  fileButton.focus();      // the menu item is hidden by now: closing the dialog returns focus here
  drawingSetDialog(() => ({ house: ed.fileDoc!.house({ dir: '.' }), raw: ed.fileDoc!.raw(), text: ed.fileDoc!.toString() }), (m) => ed.toast(m), ed.source);
};
$('#export-model').onclick = async () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  const { modelExportDialog } = await import('./model-export.ts');
  fileButton.focus();      // the menu item is hidden by now: closing the dialog returns focus here
  // what is on screen: the house with its unsaved edits, the designs shown on it, or the alternative being looked at
  modelExportDialog(() => (ed.alternative ? ed.drawnHouse! : ed.doc!.house({ dir: '.' })),
    { floor: ed.vp.site ? 'site' : ed.floorId, alternative: ed.alternative, designs: ed.designs ? designNames(ed) : '' }, (m) => ed.toast(m), ed.source);
};
$('#menu-share').onclick = async () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  const { shareDialog } = await import('./share-export.ts');
  fileButton.focus();      // the menu item is hidden by now: closing the dialog returns focus here
  shareDialog(() => ed.fileDoc!.house({ dir: '.' }), (m) => ed.toast(m), ed.source);
};
$('#menu-handbook').onclick = async () => {
  if (!panel.commitPending()) return;
  if (!ed.doc) return ed.toast(t('Open a house first.'));
  const { handbookDialog } = await import('./handbook-export.ts');
  fileButton.focus();      // the menu item is hidden by now: closing the dialog returns focus here
  handbookDialog(() => ({ house: ed.fileDoc!.house({ dir: '.' }), raw: ed.fileDoc!.raw(), text: ed.fileDoc!.toString() }), (m) => ed.toast(m), ed.source);
};
perf.mark('editor ready');
