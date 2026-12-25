// Which browser suites (test/browser/<name>.ts) cover which paths. `bun run checkpoint --browser <paths>` runs
// the smoke suites plus every suite whose globs match a changed path; `--browser=all` runs every suite.
// Add a suite here when you add a test/browser file. `secs` is the typical run time, used to start the
// slowest first; `limit` (seconds) is how long checkpoint lets it run before killing it.
export type Suite = { name: string; script: string; secs: number; limit?: number; /** machine slots it takes (tools/slots.ts), default 1: more for software-rendered 3D */ weight?: number; smoke?: boolean; env?: Record<string, string>; paths: string[] };

const APP = 'src/app/**';
export const SUITES: Suite[] = [
  // smoke: always with --browser, about a second each
  { name: 'keyboard-overlays', script: 'keyboard-overlays', secs: 2, smoke: true, paths: [] },
  { name: 'room-perimeter', script: 'room-perimeter', secs: 2, smoke: true, paths: ['src/geom/room-geometry.ts'] },
  { name: 'inspector-edits', script: 'inspector-edits', secs: 2, smoke: true, paths: ['src/app/inspector.ts', 'src/app/panel*.ts'] },
  { name: 'static', script: 'static', secs: 2, smoke: true, paths: ['src/app/build-worker.ts', 'src/app/index.html', 'src/app/main.ts'] },
  { name: 'dev-start', script: 'dev-start', secs: 6, smoke: true, paths: ['src/app/server.ts', 'test/browser/dev-start.ts'] },   // as `bun run dev` serves it
  // the rest, by what they cover
  { name: 'floor-chip', script: 'floor-chip', secs: 10, paths: ['src/app/floor-chip.ts', 'src/app/{index.html,main.ts,style.css}', 'test/browser/floor-chip.ts'] },
  { name: 'drawing-export', script: 'drawing-export', secs: 6, paths: ['src/app/{drawing-set-export,drawing-export}.ts', 'src/export/{drawing-set,drawing,pdf}.ts', 'src/app/{index.html,main.ts}', 'test/browser/drawing-export.ts'] },
  { name: 'coverings', script: 'coverings', secs: 60, limit: 260, weight: 2, paths: ['src/geom/{coverings,floor}.ts', 'src/core/capabilities.ts', 'src/ha/control.ts', 'src/viewer/core.ts', 'src/app/render-{live,mode,panel,sim}.ts', 'src/app/panel.ts', 'test/browser/coverings.ts', 'test/fixtures/coverings/**'] },
  { name: 'demo', script: 'demo', secs: 8, paths: ['tools/site.ts', 'examples/**', 'src/app/{index.html,files.ts,main.ts,palette-picker.ts,server.ts}', 'test/browser/demo.ts'] },
  { name: 'editor', script: 'editor', secs: 18, paths: [APP, 'src/core/**', 'src/geom/**', 'test/fixtures/editor/**', 'test/browser/devices.ts', 'test/browser/editor.ts'] },
  { name: 'settings', script: 'settings', secs: 6, paths: ['src/app/panel.ts', 'src/core/ops/settings.ts', 'src/app/commands.ts', 'test/browser/settings.ts'] },
  { name: 'items', script: 'items', secs: 12, paths: ['src/core/ops/item.ts', 'src/app/{catalogue,library,recent-furniture,place,commands}.ts', 'src/app/panel*.ts', 'test/browser/items.ts', 'library/models/**'] },
  { name: 'devmodel', script: 'devmodel', secs: 8, paths: ['src/core/edit-ops.ts', 'src/app/{panel,commands,tool-devices}.ts', 'test/browser/devmodel.ts', 'library/models/**'] },
  { name: 'kitchen', script: 'kitchen', secs: 10, paths: ['src/geom/furniture-built-in.ts', 'src/geom/furniture-shapes.ts', 'src/app/{catalogue,panel}.ts', 'src/core/ops/item.ts', 'test/browser/kitchen.ts'] },
  { name: 'closet-doors', script: 'closet-doors', secs: 15, paths: ['src/geom/furniture-built-in.ts', 'src/geom/furniture.ts', 'src/app/render-{sim,panel}.ts', 'src/viewer/**', 'test/browser/closet-doors.ts'] },
  { name: 'stairs', script: 'stairs', secs: 10, paths: ['src/app/tool-stair.ts', 'src/core/ops/stair.ts', 'src/geom/stair-layout.ts', 'test/browser/stairs.ts'] },
  { name: 'voids', script: 'voids', secs: 15, paths: ['src/app/{tool-void,tool-void-handles,panel-void,tool-stair,tools,editor,refusals,plan-items,plan-pick,selection-draw,selection-set}.ts', 'src/core/ops/void.ts', 'src/geom/{stairwell,plan-labels}.ts', 'test/browser/voids.ts'] },
  { name: 'stairwell', script: 'stairwell', secs: 12, paths: ['src/geom/{stairwell,floor}.ts', 'src/core/ops/stairwell.ts', 'src/app/plan-items.ts', 'src/app/viewport.ts', 'src/export/twin.ts', 'test/browser/stairwell.ts'] },
  { name: 'roofwin', script: 'roofwin', secs: 5, paths: ['src/app/tool-roof.ts', 'src/core/ops/{roofwin,balcony}.ts', 'src/geom/{roofwin,balcony}.ts', 'src/app/plan-items.ts', 'test/browser/roofwin.ts'] },
  { name: 'roof-windows', script: 'roof-windows', secs: 6, paths: ['src/app/{tool-roofwin,tool-openings,tool-roof}.ts', 'src/core/ops/roofwin.ts', 'src/geom/{roofwin,roof,site}.ts', 'test/fixtures/model/roof-windows.yaml', 'test/browser/roof-windows.ts'] },
  { name: 'roofs', script: 'roofs', secs: 4, paths: ['src/app/tool-roof.ts', 'src/core/ops/roof.ts', 'src/geom/{roof,roof-faces,dormer}.ts', 'src/app/commands.ts', 'test/browser/roofs.ts'] },
  { name: 'roof-level', script: 'roof-level', secs: 20, paths: ['src/app/{plan-roof,tool-roof,tool-roofwin,editor,main,viewport,tools,selection-draw,panel}.ts', 'src/core/roof-level.ts', 'test/browser/roof-level.ts'] },
  { name: 'outbuild', script: 'outbuild', secs: 6, paths: ['src/core/outbuild.ts', 'src/geom/outbuild.ts', 'src/core/ops/{building,canopy,ramp}.ts', 'src/app/plan-outbuild.ts', 'src/app/plan-site.ts', 'src/app/viewport.ts', 'test/browser/outbuild.ts'] },
  { name: 'settle', script: 'settle', secs: 6, paths: ['src/app/panel-settle.ts', 'src/geom/settle.ts', 'src/core/ops/building.ts', 'test/browser/settle.ts'] },
  { name: 'new-house', script: 'new-house', secs: 10, paths: ['src/app/new-house.ts', 'src/core/templates.ts', 'src/app/{main.ts,style.css}', 'test/browser/new-house.ts'] },
  { name: 'first-room', script: 'first-room', secs: 12, paths: ['src/app/{room-by-size,room-dialog,lesson,lesson-steps,tool-rooms}.ts', 'src/app/first-room.css', 'test/browser/first-room.ts'] },
  { name: 'dimension', script: 'dimension', secs: 3, paths: ['src/app/tool-dimension.ts', 'src/app/plan-dims.ts'] },
  { name: 'bugs', script: 'bugs', secs: 10, paths: [APP, 'src/tasks/**'] },
  { name: 'tools', script: 'tools', secs: 20, paths: ['src/app/tool-*.ts', 'src/app/tools.ts', 'src/app/{snap,gesture,commands,edits,place,viewport,plan*,overlay,cutaway,wire}.ts', 'src/geom/**', 'src/core/**', 'test/browser/tools*.ts'] },
  { name: 'tool-chips', script: 'tool-chips', secs: 8, paths: ['src/app/{tool-walls,tool-rooms,tool-openings,tool-stair,option-bar}.ts', 'test/browser/tool-chips.ts'] },
  { name: 'live-drag', script: 'live-drag', secs: 20, paths: ['src/app/{editor,follow-preview,main,model,viewport,selection-draw,tool-roof,tool-walls,tool-opening-drag,tool-stair,tool-site,tool-terrain,tool-rooms,tool-group}.ts', 'test/browser/live-drag.ts'] },
  { name: 'inherited', script: 'inherited', secs: 40, paths: ['src/core/inherit.ts', 'src/app/{inherited-field,panel,panel-house,panel-lighting,tool-roof}.ts', 'src/app/style.css', 'test/browser/inherited.ts'] },
  { name: 'copy-values', script: 'copy-values', secs: 25, paths: ['src/app/{field-copy,typed-value,controls,materials-library,panel,tool-roof}.ts', 'src/app/style.css', 'test/browser/copy-values.ts'] },
  { name: 'inspector-layout', script: 'inspector-layout', secs: 20, paths: ['src/app/{panel-layout,field-step,controls,option-bar,panel,panel-history,panel-house,editor,history,main}.ts', 'src/app/{style.css,index.html,agent-panel.css}', 'test/browser/inspector-layout.ts'] },
  { name: 'units', script: 'units', secs: 20, paths: ['src/core/{display-units,units,length-expr}.ts', 'src/app/{units-setting,length-input,controls,option-bar,plan-dims,room-dialog,grid,main}.ts', 'test/browser/units.ts'] },
  { name: 'option-bar', script: 'option-bar', secs: 10, paths: ['src/app/{option-bar,tool-base,tool-walls,tool-roof,tool-openings,tool-stair,plan-site,main}.ts', 'src/geom/site-features.ts', 'test/browser/option-bar.ts'] },
  { name: 'section-line', script: 'section-line', secs: 12, paths: ['src/app/{section-line,section-view,tool-section,tools}.ts', 'src/export/{section,elevation}.ts', 'src/core/{sections,ops/section}.ts', 'test/browser/section-line.ts'] },
  { name: 'sheets', script: 'sheets', secs: 10, paths: ['src/app/{sheet-layout,sheet-model,drawing-picker,drawing-choices,drawing-export,drawing-set-export,commands,main}.ts', 'src/app/{sheets.css,index.html}', 'src/core/{sheets,ops/sheet}.ts', 'src/export/{sheets,presets}.ts', 'test/browser/sheets.ts'] },
  { name: 'disk-watch', script: 'disk-watch', secs: 20, paths: ['src/app/{disk-watch,disk-merge,files,editor,main,history,changes}.ts', 'src/app/recent.css', 'src/core/alternatives.ts'] },
  { name: 'install-history', script: 'install-history', secs: 15, paths: ['src/app/{panel,panel-history,install-logic,provenance-logic}.ts', 'src/app/history.css', 'src/core/{installs,provenance,certainty-format,confidence}.ts', 'src/core/ops/install.ts', 'test/browser/install-history.ts'] },
  { name: 'context-menu', script: 'context-menu', secs: 20, paths: ['src/app/{context-menu,context-entries,room-view,room-isolation,object-states,selection-bar,selection-actions,tools,tool-openings,viewport,find,panel,main}.ts', 'src/app/selection.css', 'test/browser/context-menu.ts'] },
  { name: 'size-labels', script: 'size-labels', secs: 20, paths: ['src/app/{size-box,size-labels,overlay,tool-move,selection-draw,editor,main}.ts', 'src/app/style.css', 'test/browser/size-labels.ts'] },
  { name: 'menu-preview', script: 'menu-preview', secs: 20, paths: ['src/app/{menu-preview,removal,context-menu,selection-bar,arrange-menu,selection-actions,door-flip,electrical-view,editor,tool-move,main}.ts', 'test/browser/menu-preview.ts'] },
  { name: 'canvas-keys', script: 'canvas-keys', secs: 12, paths: ['src/app/{canvas-keys,canvas-order,selection-draw,selection-set,selection-actions,inspector,panel,shortcuts,tools,viewport,editor,main}.ts', 'src/app/style.css', 'test/browser/canvas-keys.ts'] },
  { name: 'inventory', script: 'inventory', secs: 15, paths: ['src/app/{panel,panel-records,panel-history,records-form,records-store,records-api}.ts', 'src/app/history.css', 'src/core/{records,inventory}.ts', 'src/io/records-path.ts'] },
  { name: 'fits', script: 'fits', secs: 30, paths: ['src/app/{fits,fits-logic,fits-search,panel,build-worker,renovation-view,controls}.ts', 'src/app/fits.css', 'src/core/{feasibility,feasibility-checks,feasibility-compare}.ts', 'test/browser/fits.ts'] },
  { name: 'find', script: 'find', secs: 10, paths: ['src/app/{find,find-query,find-select,collection-data,collection-list,panel,main}.ts', 'src/app/find.css', 'src/core/{spatial-filter,collections}.ts', 'test/browser/find.ts'] },
  { name: 'commands', script: 'commands', secs: 15, paths: ['src/app/{command-list,command-box,command-search,find,context-menu,context-entries,selection-bar,arrange-menu,shortcuts,main}.ts', 'src/app/{find.css,index.html}', 'test/browser/commands.ts'] },
  { name: 'custom-keys', script: 'custom-keys', secs: 20, paths: ['src/app/{keymap,shortcuts,shortcut-editor,key-labels,xray-ui,context-menu,selection-bar,command-list,main}.ts', 'src/app/{help.css,index.html}', 'test/browser/custom-keys.ts'] },
  { name: 'related', script: 'related', secs: 20, paths: ['src/app/{related-panel,related-rows,missing-panel,missing-rows,look-history,twin-data,twin-words,plan-devices,tool-devices,panel,main,commands}.ts', 'src/core/{related,nav-history,completeness,home-graph,home-graph-model}.ts', 'src/core/ops/ha-none.ts', 'src/export/audio-plan.ts', 'src/app/{index.html,style.css}', 'test/browser/related.ts'] },
  { name: 'planting', script: 'planting', secs: 20, paths: ['src/app/{planting-logic,tool-planting,panel-planting,plan-site,editor,selection-set,selection-draw,main}.ts', 'src/core/{plantings,ops/planting}.ts', 'src/geom/planting.ts', 'test/browser/planting.ts'] },
  { name: 'room-split', script: 'room-split', secs: 12, paths: ['src/app/{room-choices,room-ask,tool-room-split,tool-walls,panel,main,editor,selection-actions}.ts', 'src/core/room-repair.ts', 'test/browser/room-split.ts'] },
  { name: 'renovation-view', script: 'renovation-view', secs: 10, paths: ['src/app/{renovation-view,renovation-logic,renovation-source,project-files-api,main}.ts', 'src/app/{renovation.css,index.html}', 'src/core/{renovation,timeline,alternatives}.ts', 'src/export/drawing.ts', 'test/browser/renovation-view.ts'] },
  { name: 'guides', script: 'guides', secs: 8, paths: ['src/app/{guides,guide-layer,tool-guides,tool-base,tool-walls,tool-rooms,snap}.ts', 'test/browser/guides.ts'] },
  { name: 'proposal-review', script: 'proposal-review', secs: 6, paths: ['src/app/{proposal-review,proposals,house-track}.ts', 'src/core/certainty.ts', 'test/browser/proposal-review*.ts'] },
  { name: 'pins-trail', script: 'pins-trail', secs: 12, paths: ['src/app/{library,pinned-furniture,recent-furniture,materials-library,trail,trail-view,panel,inspector,main}.ts', 'src/app/{style.css,ai-furniture.css}', 'test/browser/pins-trail.ts'] },
  { name: 'align', script: 'align', secs: 10, paths: ['src/app/{arrange-menu,selection-actions,selection-bar,icons,commands}.ts', 'src/app/selection.css', 'src/core/ops/select.ts', 'test/browser/align.ts'] },
  { name: 'selection', script: 'selection', secs: 10, paths: ['src/app/{selection-*,object-states,tool-group,tool-move,tools,editor,shortcuts,main}.ts', 'src/app/selection.css', 'src/core/ops/group.ts', 'test/browser/selection.ts'] },
  { name: 'selection-highlight', script: 'selection-highlight', secs: 12, paths: ['src/app/{highlight,selection-draw,overlay,viewport,cutaway,tools,tool-site,editor,main}.ts', 'test/browser/selection-highlight.ts'] },
  { name: 'certainty', script: 'certainty', secs: 6, paths: ['src/app/editor.ts', 'src/core/certainty*.ts', 'src/core/ops/certainty.ts', 'test/browser/certainty.ts'] },
  { name: 'undo-view', script: 'undo-view', secs: 30, paths: ['src/app/{history-diff,history-flash,camera-history,camera-back,history,editor,overlay,selection-set,views-camera,viewport,shortcuts,main}.ts', 'src/app/{index.html,style.css}', 'test/browser/undo-view.ts'] },
  { name: 'one-select', script: 'one-select', secs: 12, paths: ['src/app/{tools,tool-move,tool-group,tool-base,tool-wall-handles,tool-walls,tool-opening-drag,selection-actions,shortcuts,main}.ts', 'src/core/ops/group.ts', 'test/browser/one-select.ts'] },
  { name: 'room-walls', script: 'room-walls', secs: 10, paths: ['src/app/{tool-walls,tool-rooms,tool-logic,tool-base,tool-wall-handles,tools}.ts', 'src/app/commands.ts', 'test/browser/room-walls.ts'] },
  { name: 'wall-curves', script: 'wall-curves', secs: 8, paths: ['src/app/{tool-wall-handles,tool-walls,tool-opening-drag,tool-openings,snap,edits,plan-dims,selection-draw}.ts', 'src/geom/{arc,wall-graph}.ts', 'src/core/edit-ops.ts', 'test/browser/wall-curves.ts'] },
  { name: 'wall-handles', script: 'wall-handles', secs: 8, paths: ['src/app/{tool-wall-handles,tool-walls,tools,tool-input,object-states}.ts', 'src/core/edit-ops.ts', 'test/browser/wall-handles.ts'] },
  { name: 'wall-trim', script: 'wall-trim', secs: 15, paths: ['src/app/{tool-wall-edit,room-choices,room-ask,selection-bar,panel,main,tool-base,option-bar,tool-input}.ts', 'src/core/ops/wall-edit.ts', 'test/browser/wall-trim.ts'] },
  { name: 'repeat-row', script: 'repeat-row', secs: 3, paths: ['src/app/tool-repeat.ts', 'src/app/tool-move.ts', 'src/app/tool-ui.ts', 'src/app/tool-base.ts'] },
  { name: 'preview-marks', script: 'preview-marks', secs: 8, paths: ['src/cli/{preview,render-marks,render-iso-marks,marks}.ts', 'src/app/{viewport,cutaway,three-scene}.ts', 'test/browser/preview-marks.ts'] },
  { name: 'inspect-tour', script: 'inspect-tour', secs: 6, paths: ['src/cli/tour.ts', 'src/core/inspect/**', 'test/browser/inspect-tour.ts'] },
  { name: 'mcp-preview', script: 'mcp-preview', secs: 20, paths: ['src/cli/mcp/**', 'src/cli/{preview,chrome}.ts', 'test/browser/mcp-preview.ts'] },
  { name: 'pathpick', script: 'pathpick', secs: 8, paths: ['src/app/tools.ts', 'src/app/tool-site.ts', 'src/app/site-pick.ts', 'test/browser/pathpick.ts'] },
  { name: 'path-profile', script: 'path-profile', secs: 15, paths: ['src/app/{panel-path-shape,path-shape-logic,panel-site}.ts', 'src/app/path-shape.css', 'src/geom/path-profile.ts', 'test/browser/path-profile.ts'] },
  { name: 'site-areas', script: 'site-areas', secs: 8, paths: ['src/app/tools.ts', 'src/app/tool-site.ts', 'src/app/site-pick.ts', 'src/app/plan-site.ts', 'src/geom/site-features.ts', 'test/browser/site-areas.ts'] },
  { name: 'garden', script: 'garden', secs: 6, paths: ['src/core/ops/garden.ts', 'src/app/tool-site.ts', 'src/app/panel-site.ts', 'src/geom/site-features.ts', 'src/core/site-features.ts'] },
  { name: 'kerbs', script: 'kerbs', secs: 5, paths: ['src/core/site-features.ts', 'src/geom/site-features.ts', 'src/app/{panel-site,plan-site}.ts', 'test/browser/kerbs.ts'] },
  { name: 'deck-railing', script: 'deck-railing', secs: 6, paths: ['src/core/site-features.ts', 'src/geom/site-features.ts', 'src/app/{panel-site,plan-site}.ts', 'test/browser/deck-railing.ts'] },
  { name: 'site-freehand', script: 'site-freehand', secs: 5, paths: ['src/app/tool-site.ts', 'src/geom/freehand.ts', 'src/geom/sketch-snap.ts', 'src/app/gesture.ts', 'test/browser/site-freehand.ts'] },
  { name: 'site-retype', script: 'site-retype', secs: 6, paths: ['src/app/tool-site.ts', 'src/app/option-bar.ts', 'src/core/ops/garden.ts', 'src/geom/freehand.ts', 'test/browser/site-retype.ts'] },
  { name: 'site', script: 'site', secs: 4, paths: ['src/app/*site*.ts', 'src/geom/site*.ts', 'src/core/site-features.ts', 'src/app/viewport.ts'] },
  { name: 'terrain-plan', script: 'terrain-plan', secs: 5, paths: ['src/app/plan-terrain.ts', 'src/app/plan-site.ts', 'src/app/main.ts', 'src/app/index.html', 'test/browser/terrain-plan.ts'] },
  { name: 'terrain', script: 'terrain', secs: 4, paths: ['src/geom/terrain*.ts', 'src/geom/site.ts', 'test/fixtures/terrain/**', 'test/browser/terrain.ts'] },
  { name: 'terrain-tools', script: 'terrain-tools', secs: 8, paths: ['src/app/tool-terrain.ts', 'src/app/{terrain-edit,panel-terrain,panel-site}.ts', 'src/core/ops/terrain.ts', 'test/fixtures/terrain/**', 'test/browser/terrain-tools.ts'] },
  { name: 'base-slab', script: 'base-slab', secs: 8, paths: ['src/geom/base-slab.ts', 'src/geom/floor.ts', 'src/geom/stairwell.ts', 'test/fixtures/model/shaft.yaml', 'test/browser/base-slab.ts'] },
  { name: 'xray', script: 'xray', secs: 8, paths: ['src/app/{xray,xray-ui,viewport,highlight,selection-draw,cutaway,shortcuts,main}.ts', 'src/app/index.html', 'test/browser/xray.ts'] },
  { name: 'cutaway', script: 'cutaway', secs: 10, paths: ['src/app/cutaway.ts', 'src/app/viewport.ts', 'src/geom/enclosure.ts', 'src/geom/scene.ts'] },
  { name: 'controls', script: 'controls', secs: 5, paths: ['src/app/{controls,theme,option-bar,panel,panel-house,panel-buildup,materials-library,tool-paint,tool-rooms}.ts', 'src/app/theme.css', 'src/app/index.html', 'test/browser/controls.ts'] },
  { name: 'house-panel', script: 'house-panel', secs: 5, paths: ['src/app/panel-house.ts', 'src/app/panel.ts', 'src/core/ops/settings.ts', 'test/browser/house-panel.ts'] },
  { name: 'palette-picker', script: 'palette-picker', secs: 6, paths: ['src/app/palette-picker.ts', 'src/app/tool-paint.ts', 'src/app/palettes-api.ts', 'src/core/palette.ts', 'test/browser/palette-picker.ts'] },
  { name: 'archive', script: 'archive', secs: 6, paths: ['src/io/archive.ts', 'src/io/project-deps.ts', 'src/app/files.ts', 'src/app/project-files-api.ts', 'test/browser/archive.ts'] },
  { name: 'recent', script: 'recent', secs: 8, paths: ['src/app/{recent,recent-ui,draft-offer,draft-match,idb,project-manifest,views-memory}.ts', 'src/app/recent.css', 'src/app/{files,editor,main}.ts', 'test/browser/recent.ts'] },
  { name: 'save-project', script: 'save-project', secs: 20, paths: ['src/app/{save-project,save-project-ui,project-export,folder-import,project-manifest}.ts', 'src/app/save-project.css', 'src/io/{project-format,archive}.ts', 'src/app/{files,editor,history,model,main}.ts', 'test/browser/save-project.ts'] },
  { name: 'versions', script: 'versions', secs: 15, paths: ['src/app/{versions,versions-store,versions-api,versions-words}.ts', 'src/core/snapshots.ts', 'src/io/snapshots.ts', 'src/app/{files,editor,main,server}.ts', 'src/app/style.css', 'test/browser/versions.ts'] },
  { name: 'coverage', script: 'coverage', secs: 8, paths: ['src/app/{coverage-overlay,panel-coverage,tool-devices,panel,controls}.ts', 'src/app/coverage.css', 'src/core/coverage.ts', 'test/browser/coverage.ts'] },
  { name: 'lighting', script: 'lighting', secs: 10, paths: ['src/app/{lighting-overlay,panel-lighting,coverage-overlay,tool-devices,panel,controls}.ts', 'src/app/lighting.css', 'src/core/lighting.ts', 'src/geom/{light-blocking,photometry}.ts', 'test/browser/lighting.ts'] },
  { name: 'electrical', script: 'electrical', secs: 10, paths: ['src/app/{electrical-mark,electrical-view,electrical-place,panel-electrical,tool-devices,panel,selection-actions}.ts', 'src/core/{electrical.ts,ops/electrical.ts}', 'src/export/electrical-plan.ts', 'test/browser/electrical.ts'] },
  { name: 'runoff', script: 'runoff', secs: 10, paths: ['src/app/{runoff-overlay,main}.ts', 'src/app/{runoff.css,index.html}', 'src/geom/{runoff,runoff-barriers}.ts', 'test/browser/runoff.ts'] },
  { name: 'underlay', script: 'underlay', secs: 6, paths: ['src/app/underlay*.ts', 'src/core/underlay.ts', 'src/core/ops/underlay.ts', 'src/app/files.ts', 'src/app/{index.html,style.css,main.ts}', 'test/browser/underlay.ts'] },
  { name: 'palette-import', script: 'palette-import', secs: 6, paths: ['src/app/palette-import.ts', 'src/app/palettes-api.ts', 'src/app/palette-picker.ts', 'src/app/server.ts', 'src/cli/palette.ts', 'test/browser/palette-import.ts'] },
  { name: 'palette-filter', script: 'palette-filter', secs: 8, paths: ['src/app/palette-picker.ts', 'src/app/palettes-api.ts', 'test/browser/palette-filter.ts'] },
  { name: 'palette-materials', script: 'palette-materials', secs: 6, paths: ['src/app/materials-library.ts', 'src/app/palette-picker.ts', 'src/app/panel.ts', 'test/browser/palette-materials.ts'] },
  { name: 'house-materials', script: 'house-materials', secs: 5, paths: ['src/app/materials-library.ts', 'src/core/ops/material.ts', 'src/app/commands.ts', 'test/browser/house-materials.ts'] },
  { name: 'badmat', script: 'badmat', secs: 5, paths: ['src/core/ops/material.ts', 'src/geom/materials.ts', 'src/app/editor.ts', 'src/app/panel.ts', 'src/app/build-worker.ts', 'src/app/model.ts', 'test/fixtures/badmat/**', 'test/browser/badmat.ts'] },
  { name: 'materials', script: 'materials', secs: 4, paths: ['src/app/{materials-library,patterns,catalogue}.ts', 'src/geom/{materials,face-paint}.ts', 'library/**'] },
  { name: 'material-library', script: 'material-library', secs: 6, paths: ['src/app/{materials-library,material-uses}.ts', 'src/core/{material-catalogue,material-swatch}.ts', 'src/core/ops/material-replace.ts', 'test/browser/material-library.ts'] },
  { name: 'sun', script: 'sun', secs: 15, paths: ['src/core/{solar,sun-study}.ts', 'src/app/render-{sim,sun,panel,mode}.ts', 'test/browser/sun.ts'] },
  { name: 'automation-try', script: 'automation-try', secs: 20, paths: ['src/app/{automation-try,render-automation,render-mode,render-panel,render-sun}.ts', 'src/core/{automation-draft,automation-sim,sha256}.ts', 'test/browser/automation-try.ts', 'test/fixtures/automation-try/**'] },
  { name: 'render', script: 'render', secs: 18, paths: ['src/app/render-*.ts', 'src/viewer/**', 'src/app/viewport.ts', 'test/fixtures/viewer/**'] },
  { name: 'render-graphics', script: 'render-graphics', secs: 30, limit: 240, weight: 2, paths: ['src/app/{render-graphics,render-mode}.ts', 'src/viewer/{profiles,core,host}.ts', 'test/browser/render-graphics.ts'] },
  { name: 'live', script: 'live', secs: 20, paths: ['src/ha/**', 'src/app/ha-*.ts', 'src/app/render-live.ts', 'src/viewer/**', 'test/ha-fake.ts', 'test/fixtures/live/**'] },
  { name: 'panel-publish', script: 'panel-publish', secs: 15, paths: ['src/ha/panel-host.ts', 'src/app/{build-worker,render-build,files}.ts', 'src/export/ha-files.ts', 'src/core/{sun-table,derived-entities}.ts', 'test/ha-fake.ts', 'test/ha-files-fixture.ts', 'test/browser/panel-publish.ts'] },
  { name: 'ha', script: 'ha', secs: 2, paths: ['src/ha/**', 'src/app/ha-*.ts', 'test/ha-fake.ts', 'test/fixtures/ha/**'] },
  { name: 'place-devices', script: 'place-devices', secs: 10, paths: ['src/app/{place-guide-panel,place-guide-api,tool-devices}.ts', 'src/core/placement-guide.ts', 'src/core/ops/place-guide.ts', 'src/io/placement-state.ts', 'test/browser/place-devices.ts', 'test/fixtures/place-guide/**'] },
  { name: 'own-model', script: 'own-model', secs: 20, paths: ['src/app/{own-model,own-model-ui,house-files,place,library,build-worker,model}.ts', 'src/io/glb-read.ts', 'test/browser/{own-model,glb-fixture}.ts'] },
  { name: 'place-looks', script: 'place-looks', secs: 25, paths: ['src/app/{look-chooser,place-guide-panel,tool-devices,panel}.ts', 'src/core/device-looks.ts', 'src/core/ops/place-guide.ts', 'test/browser/place-looks.ts', 'test/fixtures/place-looks/**'] },
  { name: 'live-place', script: 'live-place', secs: 15, paths: ['src/app/{place,tool-devices,tool-openings,place-guide-panel,editor}.ts', 'test/browser/live-place.ts'] },
  { name: 'wall-clash', script: 'wall-clash', secs: 10, paths: ['src/app/{wall-clash,tool-move,tool-walls}.ts', 'test/browser/wall-clash.ts', 'test/fixtures/wall-clash/**'] },
  { name: 'resting', script: 'resting', secs: 10, paths: ['src/core/ops/rest.ts', 'src/app/{tool-move,tool-devices}.ts', 'test/browser/resting.ts', 'test/fixtures/resting/**'] },
  { name: 'chat', script: 'chat', secs: 8, paths: ['src/app/agent-panel.{ts,css}', 'src/agent/**', 'src/app/agent-api.ts', 'src/app/{proposal-review,editor,selection-set}.ts', 'src/app/{index.html,style.css,main.ts}', 'test/browser/chat.ts'] },
  { name: 'tasks', script: 'tasks', secs: 4, paths: ['src/tasks/**', 'src/app/tasks-*.ts', 'src/app/task-marks.ts', 'src/cli/task.ts'] },
  { name: 'annotations', script: 'annotations', secs: 4, paths: ['src/tasks/annotations.ts', 'src/app/annotations-*.ts', 'src/app/task-marks.ts', 'src/app/tasks-panel.ts', 'src/app/tasks.css', 'src/app/house-track.ts', 'src/app/views-camera.ts', 'test/browser/annotations.ts'] },
  { name: 'show-placement', script: 'show-placement', secs: 4, paths: ['src/app/{index.html,style.css,main.ts}', 'test/browser/show-placement.ts'] },
  { name: 'wall-display', script: 'wall-display', secs: 4, paths: ['src/app/{index.html,style.css,main.ts}', 'test/browser/wall-display.ts'] },
  { name: 'measure-labels', script: 'measure-labels', secs: 8, paths: ['src/app/tool-measure*.ts', 'src/app/tool-dimension*.ts', 'src/app/drawing-guide*.ts', 'src/app/style.css', 'src/app/main.ts', 'test/browser/measure-labels.ts'] },
  { name: 'drawing-feedback', script: 'drawing-feedback', secs: 8, paths: ['src/app/tool-walls.ts', 'src/app/tool-rooms.ts', 'src/app/drawing-guide*.ts', 'src/app/style.css', 'src/app/main.ts', 'test/browser/drawing-feedback.ts'] },
  { name: 'assets-panel', script: 'assets-panel', secs: 6, paths: ['src/app/assets-panel.ts', 'src/io/asset-inventory.ts', 'src/app/{index.html,style.css,main.ts}', 'test/browser/assets-panel.ts'] },
  { name: 'header', script: 'header', secs: 4, paths: ['src/app/{index.html,style.css,main.ts}', 'test/browser/header.ts'] },
  { name: 'ao', script: 'ao', secs: 4, paths: ['src/viewer/ao.ts', 'src/app/viewport.ts', 'src/app/index.html', 'src/app/main.ts', 'test/browser/ao.ts'] },
  { name: 'plan-dims', script: 'plan-dims', secs: 12, paths: ['src/app/plan-autodims*.ts', 'src/core/auto-dims.ts', 'src/core/dims-settings.ts', 'src/app/tools.ts', 'src/app/style.css', 'test/browser/plan-dims.ts'] },
  { name: 'linked-dims', script: 'linked-dims', secs: 20, paths: ['src/app/{linked-snap,tool-dimension}.ts', 'src/app/plan-autodims*.ts', 'src/core/{linked-dims,ops/dimension}.ts', 'src/app/style.css', 'test/browser/linked-dims.ts'] },
  { name: 'type-length', script: 'type-length', secs: 20, paths: ['src/app/{type-length,type-length-logic,length-input,plan-autodims,plan-autodims-layout,overlay,main}.ts', 'src/core/{length-expr,ops/dimension-edit}.ts', 'src/app/style.css', 'test/browser/type-length.ts'] },
  { name: 'layers', script: 'layers', secs: 60, limit: 240, weight: 2, paths: ['src/viewer/**', 'src/app/render-mode.ts', 'src/core/capabilities.ts', 'test/browser/layers.ts', 'test/viewer-layers.test.ts'] },
  { name: 'ai-furniture', script: 'ai-furniture', secs: 20, paths: ['src/app/{ai-furniture,ai-task,my-models,model-view,library,recent-furniture,library-api,agent-api,place,catalogue}*', 'src/agent/{link,fake,task-protocol}.ts', 'src/agent/tasks/**', 'src/geom/{model-build,furniture-library}.ts', 'src/core/model-spec*.ts', 'test/browser/ai-furniture.ts'] },
  { name: 'rules', script: 'rules', secs: 12, paths: ['src/app/{panel-rules,panel-house,panel,editor,follow-preview,arrange-menu,tool-move,tool-group,tool-walls,tool-opening-drag}.ts', 'src/core/constraints*.ts', 'test/browser/rules.ts'] },
  { name: 'realistic', script: 'realistic', secs: 60, limit: 270, weight: 2, paths: ['src/app/realistic*', 'src/app/{viewport,look,main}.ts', 'src/app/index.html', 'src/viewer/ao.ts', 'test/browser/realistic.ts'] },
  { name: 'swedish', script: 'swedish', secs: 10, paths: ['src/app/i18n.ts', 'src/app/lang/**', 'src/app/{index.html,main.ts,room-dialog.ts,lesson.ts,panel.ts}', 'test/browser/swedish.ts'] },
  { name: 'swedish-panels', script: 'swedish-panels', secs: 25, paths: ['src/app/i18n.ts', 'src/app/lang/**', 'src/app/{agent-panel,annotations-panel,chat-photos,palette-picker,task-marks,tasks-panel,proposal-review}.ts', 'test/browser/swedish-panels.ts'] },
  { name: 'views-panel', script: 'views-panel', secs: 8, paths: ['src/app/views-*', 'src/core/ops/view.ts', 'src/core/views.ts', 'src/app/{index.html,main.ts}', 'test/browser/views-panel.ts'] },
  { name: 'tour', script: 'tour', secs: 40, limit: 270, paths: ['src/app/film*', 'src/app/views-*', 'src/app/viewport.ts', 'test/browser/tour.ts'] },
  { name: 'views', script: 'views', secs: 30, limit: 150, paths: ['src/viewer/**', 'src/core/views.ts', 'test/browser/views.ts', 'test/views.test.ts'] },
  { name: 'styles', script: 'styles', secs: 30, limit: 150, paths: ['src/viewer/**', 'test/browser/styles.ts', 'test/viewer-styles.test.ts'] },
  { name: 'map', script: 'map', secs: 30, limit: 300, weight: 2, paths: ['src/viewer/core.ts', 'src/viewer/host.ts', 'src/core/geo.ts', 'test/browser/map.ts'] },
  { name: 'map-panel', script: 'map-panel', secs: 30, limit: 270, weight: 2, paths: ['src/app/{panel-place,panel-house,geo-pick,render-map,render-mode,ha-api}.ts', 'src/core/ops/settings.ts', 'test/browser/map-panel.ts'] },
  { name: 'liveplan', script: 'liveplan', secs: 30, limit: 170, paths: ['test/browser/liveplan.ts', 'test/liveplan.test.ts', 'src/core/capabilities.ts'] },
  { name: 'rounds', script: 'rounds', secs: 25, limit: 150, paths: ['test/browser/rounds.ts', 'test/rounds.test.ts', 'test/fixtures/rounds/**'] },
  { name: 'designer', script: 'designer', secs: 30, limit: 170, paths: ['src/app/designer*', 'test/browser/designer.ts', 'test/presets.test.ts', 'test/fixtures/rounds/**'] },
  { name: 'parity', script: 'parity', secs: 60, limit: 240, weight: 2, paths: ['src/viewer/**', 'src/app/render-*.ts', 'src/ha/**', 'test/browser/parity.ts', 'test/ha-fake.ts', 'test/fixtures/viewer/**'] },
  // the slow one (software-rendered WebGL, ~100 s): runs when the viewer itself changes, or with --browser=all
  { name: 'seasons', script: 'seasons', secs: 15, limit: 240, paths: ['src/viewer/{season,core,index,contract}.ts', 'src/cli/seasons.ts', 'test/browser/seasons.ts'] },
  { name: 'profiles', script: 'profiles', secs: 30, limit: 300, weight: 2, paths: ['src/viewer/{profiles,core,index,contract}.ts', 'src/cli/preview.ts', 'test/browser/profiles.ts'] },
  { name: 'viewer', script: 'viewer', secs: 105, limit: 300, weight: 4, paths: ['src/viewer/**', 'test/fixtures/viewer/**', 'test/browser/viewer.ts'] },
];

/** Paths that change what every browser test does. Of package.json only what is outside `scripts`, and of this
 *  file only the rows that changed, count when the version before is known (tools/suite-table.ts). */
export const EVERYTHING = ['test/browser/guard.ts', 'test/browser/build.ts', 'tools/browser-suites.ts', 'package.json', 'bun.lock', 'tsconfig.json'];

const rx = (glob: string): RegExp => {
  let out = '', i = 0;
  while (i < glob.length) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') { out += '.*'; i += 2; if (glob[i] === '/') i++; }
    else if (c === '*') { out += '[^/]*'; i++; }
    else if (c === '{') { const j = glob.indexOf('}', i); out += '(?:' + glob.slice(i + 1, j).split(',').map((x) => x.replace(/[.+?^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|') + ')'; i = j + 1; }
    else { out += c.replace(/[.+?^$()|[\]\\]/g, '\\$&'); i++; }
  }
  return new RegExp('^' + out + '$');
};
export const matches = (glob: string, path: string): boolean => rx(glob).test(path);

/** The suites to run for the changed paths: the smoke suites, plus those whose globs match (or one named after the file). */
export function select(changed: string[], all: boolean): Suite[] {
  if (all || changed.some((p) => EVERYTHING.includes(p))) return SUITES;
  return SUITES.filter((s) => s.smoke || changed.some((p) => s.paths.some((g) => matches(g, p)) || p === `test/browser/${s.script}.ts`));
}
