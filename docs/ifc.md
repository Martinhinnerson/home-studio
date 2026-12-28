# IFC export

In the editor: **File > Export for other programs…**, then **Building model (IFC)** (#716). It needs no server, so it works in the
online editor too. The file is the one the command line writes for the same house (`src/export/model-file.ts`).
Like the command line's, it leaves out what comes from Home Assistant unless asked for (below).

On the command line, `bun src/cli/main.ts build house.yaml --ifc` also writes `house.ifc` next to `house.glb` (IFC4, ISO 16739,
STEP physical file); add `--ha-names` to keep the Home Assistant names in it. Code: `src/export/ifc.ts`, `writeIfc(house, buildResult, {name, author?, now?})`.
It works from building.json (the walls, openings, doors, rooms and stairs the build records) and the scene nodes
(furniture, lamps, roofs). Ported from ha-home-studio's `drawings/ifc.py`.

## What is exported
- IfcProject (SI units), IfcSite, IfcBuilding, one IfcBuildingStorey per floor at its elevation. House z-up metres as is;
  elements are placed relative to their storey.
- IfcWall: extruded footprint x ceiling height (angled walls too), IfcOpeningElement voids, IfcDoor and IfcWindow filling
  them with their sizes (frame and leaf/glass as simple solids, door swing side from the hinge). IfcCovering (CLADDING)
  for the facade skins, with their openings.
- IfcSlab per floor (BASESLAB under the lowest), IfcSpace per room with its name and areas (Qto_SpaceBaseQuantities: GrossFloorArea the room's outline, NetFloorArea inside the walls (format.md) less the floor's voids and hatches; stairwells stay in both),
  IfcStair (faceted), IfcRoof / IfcChimney / facade gables (faceted meshes).
- Furniture as IfcFurnishingElement, lamps as IfcLightFixture, outdoor things as IfcBuildingElementProxy:
  IfcTriangulatedFaceSet per material, with the material's colour (IfcSurfaceStyle).
- GlobalIds: 22-character IFC base64 of a SHA-1 of the element id (`door:front-door`, `window:ground:kitchen:n1`,
  `room:<floor>:<room>`, furniture uid, `wall:<floor>:<src>` ...), so a re-export keeps identities.
- Pset_WallCommon (Reference, IsExternal), IfcMaterial per wall material, and Pset_HomeStudio with ElementId, Source
  (the house file path) and, only with Home Assistant names included, HAEntityId (doors, furniture with an entity) and
  HAArea (rooms).
- The legacy ha-home-studio exporter wrote `Pset_House3D` {Material, Source} instead. Nothing reads that set (checked
  2026-12-25: neither ha-home-studio's card and integration nor this repository), so it is not written; the same
  values are `Material` and `Source` in Pset_HomeStudio. A tool that keyed on `Pset_House3D` needs the new name (#396).

## Home Assistant names (#722)
A file for an architect or a builder does not say what things are called in Home Assistant. By default the IFC here and
the editor's GLB leave out every entity id and every room's area, also inside other names: a lamp with no name of its
own is called after its kind (`Lamp Ceiling lamp`, id `<floor>:lamp:lamp`, `lamp-2` ...), the glow materials of the
lights are `Glow`, `Glow 2` ..., and the GLB's parts carry none of the extras the Home Assistant card acts on (`entity_id`,
`kind`, how a door or cover moves). Names you have given to rooms, furniture, lamps and doors stay, and so do room keys
and door names in element ids, which are the house file's own (a room's key is often the same word as its area).
To keep them: the box **Include Home Assistant names** in the export dialog (off each time, shown for GLB and IFC when
the house has any), or `build --ifc --ha-names`. A DXF never holds them.

`house.glb` written by `build` and `publish` is the card's own file and always has them; give other people the editor's
export instead. Code: `src/export/without-ha.ts`.

## What is not exported (yet)
- Terrain/ground mesh, the lamps' light settings, devices without geometry, window/door models from the library
  (windows and doors are simple solids), door swing arcs.
- Slab thickness is derived from the floor heights (gap between the floor below's ceiling and this floor), 0.15 m
  under the lowest floor; the house file has no slab thickness. Slabs are boxes under rooms and walls.
- Walls are the ceiling's height; under sloping roofs they are not trimmed to it. Angled walls get no slab part.
- No type objects (IfcWallType ...), no layered material build-up, no IfcRelSpaceBoundary, no import.
- Windows in angled walls and unmatched doors get ids derived from the wall's source path, not an element id.

## Checking
`test/export-ifc.test.ts` parses the output back (counts per type, references, GlobalIds, header). Both ha-home-studio
examples also open and pass `ifcopenshell.validate` (0 messages) with
`uv run --with ifcopenshell python -c ...`.
