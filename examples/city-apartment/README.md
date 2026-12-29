# City apartment

A home inside its building, with a city round it. Everything is invented: the apartment, the building, the streets and the neighbours. The coordinates point at open country, not at a city, and `context.geojson` is drawn for this example, not copied from any map.

## The apartment

80 m² on a street corner, on the fourth floor (the fifth storey) of seven. The front door opens from the stairwell into a hall with every other door on it. The living room and kitchen lie on the corner, with windows south and west and a balcony over South Street. The bedroom looks west and the small bedroom south. The bathroom with the washing machine and the store lie against the neighbours' flats and have no windows. Ceilings are 2.7 m.

## What it shows

| Feature | Where |
|---|---|
| The building round the home (#917) | `site.within`: an L-shaped house with a higher ground floor and a hip roof. Its outline is flush with the apartment's walls and its rows of windows stand in line with the apartment's own. **Show ▸ Building round the home** has Whole, See-through, Cut above the home and Off. |
| Neighbouring buildings | `site.context`: 23 houses, most of five to eight storeys and five towers of ten to sixteen, which shade the apartment at some hours. |
| A paved plot | `ground: slabs`, four roads with kerbs, a crossing, street trees, shops and a café, and a courtyard with a lawn and a pond. |
| Saved views | From the street, the city from above, the building cut at the apartment, the living room, and the balcony. |
| Electrical | Sockets, switches and a thermostat on four circuits. |

The house file cannot hold a date or a time. For long shadows, turn on **Sun, shadows and lamps** in Show and try 20 March: the south side has sun for most of the day, but from about 15:30 to 17:00 the fourteen-storey tower to the south-west stands in front of it.

## Try it

Run `bun run dev`, then open `/?example=city-apartment` on the port the server shows.

```sh
H=examples/city-apartment/house.yaml
bun src/cli/main.ts check $H --strict
bun src/cli/main.ts site $H within
bun src/cli/main.ts tour $H --no-images
bun src/cli/main.ts lighting $H
```

The light, sensor and media entities are placeholders; no Home Assistant is needed.
