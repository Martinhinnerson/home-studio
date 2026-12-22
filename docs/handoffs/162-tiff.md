# #162 GeoTIFF worker
- Scope: new pure single-band metric projected TIFF decoder and generated tests. Lead handles integration and commit.
- First verification: deterministic strip/tile fixtures, including byte order, compression, georeferencing and rejection cases.
- Implemented src/cli/terrain-tiff.ts and test/terrain-tiff.test.ts. Classic north-up projected TIFF, strip/tile, uncompressed/Deflate, integer and floating-point predictors, NODATA, 4M sample cap.
- Verified bun test test/terrain-tiff.test.ts (6 passing, including CLI preview) and bun run typecheck. Lead will run full integration and own commit. Explicit metre GeoKey or supported known metric projection required.
