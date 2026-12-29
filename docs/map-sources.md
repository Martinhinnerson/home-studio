# The ground under the house in Live (#406, #692)

Live ▸ Surroundings ▸ **Map** draws map tiles on the ground round the plot, fading out towards its edge (the last
third of the radius). It is off until switched on, and a note first says which service is asked and what it learns:
roughly where the house is (the tile coordinates) and, for services the browser asks itself, your IP address. The
choices are kept in this browser (localStorage), never in the house file.

| Ground | Asked by | Credit |
| --- | --- | --- |
| Street map: OpenStreetMap, `tile.openstreetmap.org` | the browser | © OpenStreetMap contributors (linked) |
| Aerial photo: Esri World Imagery, `server.arcgisonline.com` | the browser | Powered by Esri · Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community. The note links Esri's [terms of use](https://www.esri.com/en-us/legal/terms/full-master-agreement). |
| Orthophoto: Lantmäteriet (Sweden) | the dev server, with the owner's account | © Lantmäteriet |
| An own tile address (Advanced) | the browser | Map: the host |

## Lantmäteriet

Shown only when the dev server has an account. Enter it under Live ▸ Surroundings ▸ Advanced ▸ Lantmäteriet; the dev
server keeps it in `<config>/lantmateriet.json` (`HOME_STUDIO_CONFIG`, else `~/.config/home-studio`; mode 0600), the
way it keeps Home Assistant's `ha.json`:

```json
{ "url": "<service address, optional>", "username": "…", "password": "…" }
```

The browser asks `GET /api/map/lm/{z}/{x}/{y}` of the dev server (localhost only, same origin, development only). The
server fills in the service address, adds the credentials (HTTP Basic, or `{key}` in the address), and passes on only
the picture: never the upstream's error text, and the password is never sent back to the page
(`GET /api/map/lm/status` says only whether one is saved). Code: `src/app/map-lm-api.ts`.

**Unverified.** Lantmäteriet's technical description could not be read when this was written. The default address is
their Ortofoto Visning WMS as published for version 1.6 (`https://maps.lantmateriet.se/ortofoto/wms/v1.3`, layer
`Ortofoto_0.16`), asked with `GetMap` in EPSG:3857 so that one picture is one Web Mercator tile. If your account's
service is another (a WMTS, another layer, another version), put its address in the settings with these placeholders:

| Placeholder | Filled with |
| --- | --- |
| `{z}` `{x}` `{y}` | the Web Mercator tile |
| `{bbox3857}` | the tile in Web Mercator metres, `minx,miny,maxx,maxy` |
| `{bbox3006}` | the box round the tile in SWEREF 99 TM, easting first (WMS 1.1.1 `SRS=EPSG:3006`) |
| `{bbox3006ne}` | the same, northing first (WMS 1.3.0 `CRS=EPSG:3006`) |
| `{bbox4326}` | `minlon,minlat,maxlon,maxlat` |
| `{key}` | the password or API key, for services that take it in the address |

The same services can be the plan's underlay: [Underlay ▸ From map](#underlay-from-a-map).

SWEREF 99 TM's grid is turned a degree or three from Web Mercator's in Sweden, so pictures asked in EPSG:3006 meet less
neatly at the tile edges than ones asked in EPSG:3857. Lantmäteriet's own terms apply to what the account may show.

## In the Home Assistant card (#697)

The dashboard card (ha-home-studio) offers the same Ground choice: Layers ▸ Ground, or `map: off|osm|esri|lm` in the
card's config, remembered per browser like its other layers, with the same first-use note per service (it shares the
`home-studio:map-agreed` key with Live). OpenStreetMap and Esri are asked by the browser. Lantmäteriet goes through
the integration instead of the dev server: the account is kept in the config entry's options (Settings ▸ Devices &
services ▸ Home Studio ▸ Configure), never sent to the browser, and `/api/home_studio/map/lm/{z}/{x}/{y}` adds it,
with the same address template, placeholders and unverified default as `src/app/map-lm-api.ts` (ported to Python in
ha-home-studio's `custom_components/home_studio/ground.py`). The card asks the websocket command
`home_studio/map/status` whether it is configured; the answer carries a tile address with a 24-hour ticket (the viewer
loads tiles as pictures, which cannot send Home Assistant's token), never the account. Browser check:
`test/browser/card-map.ts`. Details: ha-home-studio's docs/dashboard.md, Ground.

## Neighbouring buildings from OpenStreetMap in the editor (#794)

House settings ▸ Place on map ▸ **Fetch neighbouring houses…** asks first, then the browser asks `overpass-api.de` for the
building outlines within 150 m of the house's place (latitude, longitude and radius; the service also sees your IP
address) and saves them beside the house as `<house>.context.geojson` with the OpenStreetMap credit (ODbL), the file
`geo fetch-context` writes. Only a house whose folder can be written takes it. Buildings on the plot are in the file
and are not drawn: they are the house's own.

With a larger **How far round the house** (Show ▸ Around it, #894; at most 500 m) the same request asks for that radius, and
the dialog says which. The file notes how far it was asked for (`radius`) and what each outline looked like when it came
(`fetched`: way number and a short mark), so fetching again (here or with `geo fetch-context`) keeps the buildings somebody
changed, added or took out. A file without those notes (older, made by hand, from Lantmäteriet) is kept whole, and only
buildings further out than it reaches are added. To start over: `geo fetch-context --replace`, or delete the file.
`geo fetch-context --source lantmateriet` writes the file anew.

## What the account can give (#928)

`geo account` says it before anything is fetched. Lantmäteriet has two families of products, each ordered and approved
alone on Geotorget: **direct** services that answer a question at once, and **downloads**, files that an open STAC
catalogue lists. One can answer 403 while the other works.

| Product on Geotorget | Kind | Read by |
| --- | --- | --- |
| Byggnad Direkt | direct | `geo fetch-context --source lantmateriet` |
| Fastighetsindelning Direkt | direct | `geo fetch-boundary` |
| Ortofoto Visning | direct | the map on the ground and Underlay ▸ From map |
| Byggnad Nedladdning, vektor | download | `geo fetch-context --source lantmateriet`, when Byggnad Direkt answers 403 |
| Fastighetsindelning Nedladdning, vektor | download | nothing yet: a map program, then `import-parcel` |
| Markhöjdmodell Nedladdning | download | `geo fetch-heights` |
| Ortofoto Nedladdning | download | `geo fetch-photo` |

**What is sent:** the account, to Lantmäteriet (Ortofoto Visning: to the address in the settings), with one small question
a product: the direct services about Stortorget, a public square in Stockholm, the files for their first byte. No house
is read and nothing of one is sent. Without an account nothing is asked. Each product gets a `state`: `answers`,
`not ordered` (403, or a 401 when the same login works for another product), `login refused` (401 everywhere),
`no answer`, `unclear` with a `note`, `not asked`. Code: `src/cli/geo-account.ts`; tests: `test/geo-lm-download.test.ts`.

## Neighbouring buildings and the property line from Lantmäteriet (#694)

Two commands use the same account file (`<config>/lantmateriet.json`, its `username` and `password`; the `url` there
is only the orthophoto's). They go on the network only when run, send the username and password only as HTTP Basic
authentication to Lantmäteriet, and never print them or pass on Lantmäteriet's error texts. Code:
`src/io/lantmateriet.ts` (what is asked and how the answers are read), `src/cli/geo-lm.ts` (asking),
`src/cli/geo.ts`. Tests run against a fake service on this computer (`test/geo-lm.test.ts`).

| Command | Product | Access point | Licence |
| --- | --- | --- | --- |
| `geo <house> fetch-context --source lantmateriet [--radius 150] [--write]` | Byggnad Direkt v3 (REST) | `https://api.lantmateriet.se/distribution/produkter/byggnad/v3` | CC BY 4.0, © Lantmäteriet |
| `geo <house> fetch-boundary [--collection ID] [--write]` | Fastighetsindelning Direkt (OGC API Features) | `https://api.lantmateriet.se/ogc-features/v1/fastighetsindelning` | CC BY 4.0, © Lantmäteriet |

**Getting access.** Both products are high-value datasets (EU Open Data Directive): free of charge, CC BY 4.0, with
Lantmäteriet's extra terms for free products that hold personal data. They are not open without an account: make a user
on [Geotorget](https://geotorget.lantmateriet.se), order *Byggnad Direkt* (and *Fastighetsindelning Direkt* for the
property line), and wait for Lantmäteriet's review of the order (*juridisk prövning*: the property register act and
GDPR). Then enter the Geotorget username and password under Live ▸ Surroundings ▸ Advanced ▸ Lantmäteriet, or in the
file. Without them the commands say this and ask nothing. A 403 means the account has no access to that product yet.

**Buildings.** `POST /referens/geometri` with a GeoJSON Point at the anchor in SWEREF 99 TM
(`urn:ogc:def:crs:EPSG::3006`, easting first) and `buffer` = the radius gives the building ids; `POST
/?includeData=basinformation,geometri&srid=3006` with up to 250 ids gives a FeatureCollection whose outlines are in
`properties.byggnadsdel[].byggnadsyta.yta`. They are converted to longitude and latitude with `src/io/crs.ts` and written
in the same GeoJSON shape as the OpenStreetMap path (`<house>.context.geojson`, with `attribution: "© Lantmäteriet"` and
`licence`), each with its purpose (`building: "Bostad: Småhus friliggande"`) and `lm_id`. Buildings whose middle lies on
the plot (the house itself, its sheds) are left out, as are deregistered ones. The service takes no area over
1 000 000 m², so the radius is at most 500 m. Byggnad Direkt has **no height or storeys**: the neighbours get the
viewer's 6 m default (a `height` or storey count in a later version would be read).

**Buildings from the download product (#928).** When Byggnad Direkt answers 403 (and only then), or with
`--product download`, the buildings are taken from *Byggnad Nedladdning, vektor*; the output says so (`product`, `note`,
`files`). `GET https://api.lantmateriet.se/stac-vektor/v1/search?collections=byggnader&bbox=…` **sends the box** `--radius`
metres round the anchor, in longitude and latitude and without the account, and names the municipality's file. The file
(a zip with one GeoPackage, some tens of MB, at most 200 MB) is downloaded with the account, read, and deleted. Buildings
that reach within the radius are written the same way as Byggnad Direkt's. A GeoPackage is an SQLite file, which Bun reads
itself (`bun:sqlite`), so nothing was added for it. Curved outlines are not read; how many were left out is a warning. A
file without a layer that is recognised is refused with the list of its layers. `--product direct` never falls back.
Code: `src/cli/lm-buildings-file.ts`, `src/cli/lm-files.ts`.

**Property line.** `GET /collections` names the service's collections; the one of property areas
(*registerenhetsområden*) is chosen by its id or title (not samfälligheter, fishing areas, boundary points), or given with
`--collection`. `GET /collections/{id}/items?bbox=…` asks a box of a few metres round the anchor in CRS84 (OGC API
Features' default); answers in SWEREF 99 TM metres are read too. The area that holds `site.geo`'s anchor is written as
`site.parcel` through the same steps as `import-parcel` (`importParcel`, `writeImportedParcel`, the certainty check):
through `site.registration` when its survey points name their system, else on `site.geo`'s plane; setbacks and
hand-moved corners stay unless `--replace`. A property in several parts gives the part under the anchor; holes are left
out with a warning. It is refused for a house file with building designs shown on it (`shown-mark.ts`). The lines are
not legally binding (Lantmäteriet says so of the product); a surveyed boundary is still the truth.

### What is verified (December 2026)

Verified from Lantmäteriet's public documentation, without asking their API:

- The two access points, their kind (REST; OAPIF), that both are free, CC BY 4.0, need an ordered and reviewed product
  on Geotorget, and the products' descriptions: Geotorget's product cards (*Byggnad Direkt*, product 540307;
  *Fastighetsindelning Direkt*, product 50700103).
- Byggnad Direkt v3 in full: paths, request bodies, `includeData`, `srid`, the 250-id and area limits, HTTP Basic or
  OAuth 2.0, the GeoJSON answer and that it has no height: the OpenAPI description `byggnad-3.0.3.yaml` and schema
  `byggnad-3.0.3.json` under `https://namespace.lantmateriet.se/distribution/produkter/byggnad/v3/`.
- The download catalogues `stac-vektor/v1` and `stac-bild/v1`: that they answer without an account, that `/search` takes
  `bbox` in longitude and latitude, the collection `byggnader` (CC BY 4.0, one item a municipality, asset `data`, a zip on
  `dl1.lantmateriet.se`, SWEREF 99 TM) and `fastighetsindelning`: read from the catalogues' own pages.
- That a file is downloaded with the Geotorget username and password: Lantmäteriet's guide *Guide, nedladdning av ortofoto*.
- That Lantmäteriet's HVD APIs take HTTP Basic (Geotorget username and password) for people and organisations, and
  OAuth 2.0 keys from the API portal for organisations: Lantmäteriet's HVD presentations (GIS-samverkan 2025-03-04,
  Kartdagarna 2026-03-11).

**Checked with real files** (three municipalities, 68,000 buildings, December 2026): the zip holds `byggnad_kn<code>.gpkg`
with one layer `byggnad` in EPSG:3006, multipolygons, and the columns `objektidentitet`, `andamal1`, `objekttyp` and
`huvudbyggnad`; every shape is read. A house near a border may be in the next municipality's file. The command itself has
not been run against the service.

**Not verified**: Fastighetsindelning Direkt's technical description sits behind a Geotorget login, so its collection
ids, attribute names (the designation is read from any `…beteckning` property) and whether it answers in CRS84 by
default are taken from the OGC API Features standard, not from Lantmäteriet. If the collection is not found the command
lists the ones there are; pass `--collection`. Whether the coordinates in Byggnad Direkt's JSON are easting first is
taken from the request example in the OpenAPI description; northing-first pairs are recognised and turned. Nothing here
has been run against the real service. OAuth 2.0 (client credentials) is not supported: use the Geotorget username and
password.

## Ground heights for the plot (#727)

`geo <house> fetch-heights [--source lantmateriet|copernicus] [--radius 100] [--out file.tif] [--datum H] [--replace] [--write]`
fetches the ground's heights round the plot. It **sends the box round the plot** (the plot and `--radius` metres from its
middle, at most 1000, in longitude and latitude) to the service and nothing else of the house; the help text and the
first line it prints (on stderr) say so. Only the parts of the tiles that the box needs are downloaded, with HTTP byte
ranges (`src/io/cog-window.ts`); a server that sends whole files instead is let do it, with a warning (at most 160 MB).
The heights are put on one grid (1 m for Lantmäteriet, 10 m for Copernicus) in the survey points' system, else SWEREF 99
TM (outside Sweden the UTM zone), written as a float32 GeoTIFF beside the house (`<house>.heights.tif`, also in a dry
run; `src/io/tiff-write.ts`) and, with `--write`, brought into `site.terrain` by `terrain import`'s op
(`importHeights` in `src/cli/terrain-import.ts`): contour lines and spot heights, `source: import`. Placement is through
`site.registration` when its survey points name their system, else through `site.geo`. Code: `src/io/elevation-sources.ts`,
`src/cli/geo-heights.ts`; tests against a fake STAC API and a fake bucket: `test/geo-heights.test.ts`.

| Source | What | Access point | Licence |
| --- | --- | --- | --- |
| `lantmateriet` (default) | Markhöjdmodell grid 1: the bare ground, 1 m, RH 2000; STAC collection `dtm-cog` | `https://api.lantmateriet.se/stac-hojd/v1` (`GET /search?collections=dtm-cog&bbox=…`) | CC BY 4.0, © Lantmäteriet |
| `copernicus` | Copernicus DEM GLO-30: a **surface** model (DSM), 30 m, heights above EGM2008 | `https://copernicus-dem-30m.s3.amazonaws.com/<tile>/<tile>.tif` | Copernicus DEM licence, free with attribution |

**Lantmäteriet.** The same account file as above (`<config>/lantmateriet.json`); order *Markhöjdmodell Nedladdning* on
Geotorget. Without an account the command says how to get one and sends nothing. The username and password go as HTTP
Basic authentication to the STAC API and to the tiles' addresses only when they are the API's own or Lantmäteriet's
(`https://*.lantmateriet.se`); a tile elsewhere is left out. Redirects are refused, and neither the password nor the
service's error texts are ever printed. Each item's `data` asset is read; `EPSG:5845` (SWEREF 99 TM + RH 2000) is read
as SWEREF 99 TM.

**Copernicus.** Open, no account. A 1° tile is named by its south-west corner: `Copernicus_DSM_COG_10_N59_00_E018_00_DEM`
(`S`/`W` for south and west, latitude in two digits, longitude in three). The sea has no tiles; a missing tile is said.
Trees and roofs count as ground in a surface model, and 30 m is coarse: it is only good for the broad slope. EGM2008
heights lie a few decimetres from RH 2000. The output says this.

### What is verified (December 2026)

- Lantmäteriet's STAC API root `https://api.lantmateriet.se/stac-hojd/v1/`, its `/search` (GET and POST), the collection
  `dtm-cog` (*Markhöjdmodell*, 1 m GeoTIFF/COG, CC BY 4.0, `proj:code` EPSG:5845), the item shape (asset `data`, type
  `image/tiff; application=geotiff; profile=cloud-optimized`, hrefs on `dl1.lantmateriet.se`) and tiles of 2.5 to 10 km:
  read from the API's own `/collections` and `/collections/dtm-cog/items`, which answered without an account.
- Copernicus GLO-30 on AWS: the bucket, the tile names, Deflate with the floating-point predictor, 1024-pixel tiles, the
  widths per latitude band, the sea without tiles: the bucket's readme (`copernicus-dem-30m.s3.amazonaws.com/readme.html`)
  and `tileList.txt`.

**Not verified**: Lantmäteriet's guide (`guide_radiant_earth_markhojdmodell.pdf`) and technical description could not
be read, so **how the API and the downloads are authenticated is not verified**: HTTP Basic with the Geotorget account
is assumed, as for the other HVD products. Whether `GET /search` takes `bbox` in longitude and latitude (the STAC
standard) is not checked against the service, nor whether downloads from `dl1.lantmateriet.se` answer byte ranges (if
not, a 10 km tile is downloaded whole, which may be over the 160 MB limit). The tile's internal tiling and compression
are not stated (LZW, Deflate and none are read; BigTIFF is not). For Copernicus, that the file inside each folder is
`<tile>.tif`, the vertical datum EGM2008, float32 samples and the exact attribution wording are from the product's
general description, not from the pages read. Nothing here has been run against the real services.

## Aerial photo of the plot (#929)

`geo <house> fetch-photo [--list] [--leaves on|off] [--year N] [--margin 10] [--floor ID] [--out F.jpg] [--replace] [--write]`
puts Lantmäteriet's aerial photo of the plot (and `--margin` metres round it, at most 200) under the plan as the ground
floor's reference picture (`underlay`): already scaled, turned to the model's own axes, placed and locked. Unlike
**From map** below it needs no browser, has the photo's own pixels, and lets you choose the day.

| Run as | What is sent | What is written |
| --- | --- | --- |
| (nothing more) | nothing | nothing; it says what the other two would send and write |
| `--list` | **the box round the plot**, in longitude and latitude, to the open catalogue `api.lantmateriet.se`, without the account | nothing; it lists the photos with day, leaves, metres a pixel and how much of the box they cover |
| `--write` | the same box, then the account with byte-range requests for the parts of the photo's files that the box needs | `references/aerial-photo.jpg` (`assets/references/` in a project folder; `-2023`, `-leaves-off` when asked for) and the floor's `underlay` |

- **Source:** *Ortofoto Nedladdning*, STAC catalogue `https://api.lantmateriet.se/stac-bild/v1`, `GET /search?bbox=…`. Files of
  one collection (`orto-<area>-<year>`), kind and pixel size are one photo; two or more are joined. Colour photos
  (`rgb`, `rgbi`) are taken, grey ones (`gra`, `pan`: the oldest) when there is no other or with `--year`; infrared (`cir`) and the
  surface model's photos (`orto-dsm-cog`, another product) are not.
- **Leaves** are guessed from the day and the latitude, since the catalogue does not say: `off`, `on`, `soon` (about when they
  come out or fall) or `unknown` (only the year is known). Before leaves for ground, hedges and shores; with leaves for crowns.
- **Limits:** at most 40 million pixels are read (at 0.16 m a pixel a box of about 1000 x 1000 m) and 12 million written,
  4096 a side; a larger plot gets larger pixels. A server that sends no parts of files may send at most 160 MB.
- **How exact:** Lantmäteriet gives a mean error of 0.2 m at 0.16 m a pixel, 0.3 m at 0.25 m, 0.8 m at 0.4 m and about 1 m at
  0.5 m. The photo is straightened by the ground's heights: a roof or a tree top may lean from where it stands.
- **Licence:** CC BY 4.0, © Lantmäteriet. A copy may be kept; the credit, with the photo's day and that it was cut and turned, is
  kept with the underlay (`credit`) and drawn in the picture's corner.
- Files are read as GeoTIFF with 8 bits a band, uncompressed, LZW or Deflate (no dependency). Another packing, JPEG too,
  is refused with a message that names it.

Look at outlines on it with `preview <house> --view plan --floor site --underlay --out site.png` (docs/agent-guide.md). Code:
`src/cli/geo-photo.ts`, `src/io/photo-sources.ts`, `src/io/cog-window.ts`; tests with made-up photos: `test/geo-photo.test.ts`.

### What is verified (December 2026)

- From the catalogue's own pages, without an account: the collections, `flygar`, `datetime`, `spektraltyp`, `upplosning`,
  `proj:code` EPSG:3006 and `proj:bbox`, the asset `data` (a cloud-optimized GeoTIFF on `dl1.lantmateriet.se`), CC BY 4.0, and that
  `/search` takes `bbox` in longitude and latitude. That the date is 1 January where only the year is known.
- From Lantmäteriet's product description *Ortofoto* 3.9 (2021-11-10): the order of the bands (red, green, blue, infrared), 8
  bits a band, pixels without a picture are 0,0,0, LZW, the mean errors.
- From *Guide, nedladdning av ortofoto*: a file is downloaded with the Geotorget username and password.

**Known from another program** (GDAL, December 2026): a photo file at `dl1.lantmateriet.se` was read in parts with HTTP
Basic, and is packed with LZW. **Not verified**: this command itself has not been run against the real files.

## Underlay from a map (#693)

Plan view ▸ Underlay image ▸ **From map…**, on a building's ground floor, puts the plot and 10 m round it under the
plan as a traced-over picture, already scaled, turned and placed, and locked. It needs House settings ▸ Place on map (`site.geo`).

- The zoom is the finest whose pixels are at least 0.1 m on the ground (at most zoom 19; about 0.15 m in southern
  Sweden), coarser when more than 64 tiles would be needed. The tiles are fetched by the browser (Lantmäteriet's through
  the dev server, as above), four at a time, and stitched in a canvas.
- Metres a pixel come from the zoom and the latitude. The picture is stretched a fraction of a percent vertically so
  that it matches the plan's local frame (core/geo.ts, metres per degree of the ellipsoid) and one `width` places every
  pixel; north on the picture is turned to north on the plan (`rot` = `north_deg`, counter-clockwise like every
  underlay turn), and `site.geo`'s anchor lies on its latitude and longitude.
- The note per service is the same one Live's map shows, and is remembered the same way (in this browser).
- The credit is kept with the underlay (`credit`) and drawn in the picture's bottom right corner.

| Ground | Stored | Credit |
| --- | --- | --- |
| OpenStreetMap | beside the house, `references/map-openstreetmap.png` (`assets/references/` in a project folder) | © OpenStreetMap contributors |
| Esri World Imagery | **never**: Esri's terms do not allow a stored copy of its imagery, so the underlay keeps only the address `map:esri/<z>/<x0>/<y0>/<x1>/<y1>` and fetches the tiles again when the house is shown (after the note, in a browser that has not answered it). Not copied by Save As or project archives. | Powered by Esri · Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community |
| Lantmäteriet orthophoto | beside the house, `references/map-lantmateriet.jpg`; your account's terms apply | © Lantmäteriet |

Code: `src/app/underlay-map.ts` (fetching, stitching, the entry) and `src/app/underlay-map-logic.ts` (the maths).
