# IFC export

In the editor: **File > Export for other programs…**, then **Building model (IFC)** (#716). It needs no server, so it works in the
online editor too. The file is the one the command line writes for the same house (`src/export/model-file.ts`).

On the command line, `bun src/cli/main.ts build house.yaml --ifc` also writes `house.ifc` next to `house.glb` (IFC4, ISO 16739,
STEP physical file). Code: `src/export/ifc.ts`, `writeIfc(house, buildResult, {name, author?, now?})`.
It works from building.json (the walls, openings, doors, rooms and stairs the build records) and the scene nodes
(furniture, lamps, roofs). Ported from ha-house3d's `drawings/ifc.py`.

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
  (the house file path), HAEntityId (doors, furniture with an entity), HAArea (rooms).
- The legacy ha-house3d exporter wrote `Pset_House3D` {Material, Source} instead. Nothing reads that set (checked
  2026-12-25: neither ha-house3d's card and integration nor this repository), so it is not written; the same
  values are `Material` and `Source` in Pset_HomeStudio. A tool that keyed on `Pset_House3D` needs the new name (#396).

## What is not exported (yet)
- Terrain/ground mesh, the lamps' light settings, devices without geometry, window/door models from the library
  (windows and doors are simple solids), door swing arcs.
- Slab thickness is derived from the floor heights (gap between the floor below's ceiling and this floor), 0.15 m
  under the lowest floor; the house file has no slab thickness. Slabs are boxes under rooms and walls.
- Walls are the ceiling's height; under sloping roofs they are not trimmed to it. Angled walls get no slab part.
- No type objects (IfcWallType ...), no layered material build-up, no IfcRelSpaceBoundary, no import.
- Windows in angled walls and unmatched doors get ids derived from the wall's source path, not an element id.

## Checking
`test/export-ifc.test.ts` parses the output back (counts per type, references, GlobalIds, header). Both ha-house3d
examples also open and pass `ifcopenshell.validate` (0 messages) with
`uv run --with ifcopenshell python -c ...`.
