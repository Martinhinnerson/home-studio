# Round 6 offline card comparison

**Hold publication for owner review.** The candidate builds successfully with numeric shell flags supported. No owner YAML or live files were edited. This check compares two artifacts, so it cannot separate changes to the house source from exporter differences.

## Reproduction and recovery

The ignored local directory `out/handover6/` holds private evidence. Keep it out of Git. The deployed model and twin were copied together to `backup/`, restored into empty scratch storage in `restore/`, and both restored files compared byte for byte with their deployed counterparts. Chrome loaded the restored pair and the candidate in `new/` using the same sibling card preview with simulated states and external requests blocked. No live rollback or HA service calls were made.

Open `pairs.png` for restored on the left and candidate on the right. Full resolution files use the row name plus `-restore.png` or `-new.png`. The local `twin.diff` and `glb.diff` contain the full JSON differences, including GLB metadata, not binary vertex data.

| Row | Simulated state | Observations |
| --- | --- | --- |
| ground | Lamps off | Similar layout. Candidate exterior and lawn show stronger rectangular shading near the road. |
| active | All lamps, open doors, motion, leaks, temperature | Both show warm illumination, occupancy tint, temperature key and attention overlays. |
| upper | Sensors on | Same overall layout and lit areas. Check the window metadata below. |
| basement | Sensors on | Both load. More alert labels visible in the candidate capture. Overlay timing may affect this. |
| rain | Outdoor, rainy, wet ground | Rain visible in both. Lawn shading and roof edges differ. |
| all | Exploded floors | All three levels visible and in the same order. |

Each row started at its selected floor. These captures test simulated rendering, not real entity updates or the timing of interactive transitions.

## Data comparison

- All 31 device records match after ignoring order. All 33 lamp bindings remain. Four ground-level lamp points moved, by approximately 7, 10, 41 and 66 cm.
- All 19 rooms remain. One upper room centre differs by 1 mm. Motion, leak and power arrays match exactly, as do floors, grid, car and mower.
- The element list fell from 50 to 49. An unbound upper window is absent and a ground door height changed from 2.10 to 2.05 m. Check the opening in the viewer before inferring missing geometry from the metadata alone.
- Wall data changed on all floors. Basement records rose from 18 to 20. The other counts are unchanged. Site footprint, roof and build metadata differ.
- GLB nodes fell from 324 to 316, meshes from 318 to 310 and triangles from 196,752 to 181,908. Materials rose from 184 to 322. Role tagging changed, including 15 to 16 window nodes. A node count is not an opening inventory.
