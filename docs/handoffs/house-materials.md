# house-materials (task #124, claude-materials)
Done: material.add/set/delete in src/core/ops/material.ts (fields name, color, rough, metal, alpha, like, pattern, scale, cover;
delete refused while used unless replace_with = id or #rrggbb; replaces every use incl. other materials' `like`; name/id/uid/key/entity
text is never a use). Registered in commands.ts (import, COMMANDS spread, one case, two type lines).
UI: Materials tab "This house" cards have Edit / Copy / Delete; one dialog (materials-library.ts materialDialog) for new/edit/copy with
live swatch + sheen ball (rough, metal, alpha), saved as one undo step through applyCommands; delete of a used material asks for a
replacement. Pickers (#material-list datalist, panel materialIds) already list the house's own materials first.
Tests: test/material-ops.test.ts, test/app-materials-library.test.ts (+copyId/sheen), test/browser/house-materials.ts (row in
tools/browser-suites.ts, `bun run test:house-materials`; SHOT_DIR=... saves screenshots).
Rebuild (scratch copy only, owner's folder untouched), simplified per the owner: 43 reference materials -> 16 custom + builder ids.
Merges: fiskben->herringbone, tragolv->wood_floor, klinker->floor_tiles, klinker_entre->stone_tiles, kakel->wall_tiles, betong->concrete,
stal->steel, hack->hedge, lov_ljus->leaves, buske_mork->shrub_dark, bjorkstam->birch_bark, jord->soil, matta_gra/stol_gra->grey, tacke->bedding;
hogtalare_*/bord_svart/kontorsstol/bankskiva->svart; ytterdorr/innerdorr/element/duk->vit; stol_gron/sideboard_gron->gron;
ytterdorr_antracit->dorr_antracit. Kept: fasad, sockel, panel_vit, vagg_gra, dorr_antracit, vit, svart, ek, matta, soffa, stol_brun, gron,
koksluckor_morka, lucka, skorsten, skorsten_tegel. Batches in scratchpad/materials: batch-materials.json (16 add), batch-repoint.json
(52 floor/wall/roof/item .set), batch-doors.json (22 opening/wall .set). Fields kept: all nine are read by the builder.
Not done: list finishes (bands) stay plain colours (G12); the HA card ignores `scale`.
