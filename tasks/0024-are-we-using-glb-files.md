---
id: 24
title: Are we using glb files?
status: done
labels:
  - question
created: 2026-12-20T22:13:23.736Z
by: owner
---

Are we using .glb for our models? It would be nice if we follow standards that exist.
Also for the house file, is yaml the best option?

## Log

- 2026-12-21T02:12:31.812Z claude: Yes. Every model is glTF 2.0 binary (.glb), the Khronos standard: the library (library/kenney/*.glb), a house's own models, and the output house.glb. Home Assistant data rides in glTF 'extras', which the standard allows. The house file is YAML checked by a JSON Schema (schema/house.schema.json, also a standard). YAML suits a file people and agents edit by hand: comments, readable diffs, short. The building industry's exchange standard is IFC (ISO 16739). ha-house3d already exports house.ifc from building.json. Suggestion: keep YAML as the source, add IFC export to home-studio itself, and maybe IFC import later. JSON would lose comments; IFC is too verbose to edit by hand.
- 2026-12-21T02:12:31.844Z claude: status: done
- 2026-12-21T02:12:31.844Z claude: Answered above.
