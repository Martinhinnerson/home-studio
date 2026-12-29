---
name: furnish-and-style-rooms
description: Furnish and style the rooms of a house in Home Studio so that they look like homes people live in, not a showroom - colours, layouts, kitchen, lamps, curtains, plants and the small things. Use when the owner asks for new styles, designs, furniture layouts or colour schemes, says "it does not look like a real house", "too bland", "too out there", "make it cosier", or in Swedish "inred", "möblera", "nya stilar", "ser inte ut som ett riktigt hem", "färgschema", "gardiner och växter". For how to keep ideas apart and make pictures, see house-proposals-and-renders.
---

# Furnish and style rooms

`hs` is `bun src/cli/main.ts`. The counts below come from one study (December 2026) of pictures of about 45 ordinary homes for
sale or in reportages in Sweden, Norway, Denmark and Finland. Use them as a starting point there; for another place
or taste, look at real homes first (section 1). The owner's own words always win.

## 1. Before drawing anything

1. Write down what is **fixed**: the TV and its wall, fireplace, window and door frames, kitchen drains, radiators,
   anything marked confirmed. Fixed things stay in every proposal.
2. Ask, or read from what they said: calm or colourful, who lives there, what they liked and disliked before.
3. **Look at real homes, not at trend articles.** Listings and reportages of lived-in homes of the same age and
   country. Count what is there (sofa kind, wall colour, curtains). Trend pages give curved sofas and limewash that
   almost nobody has. Pictures are for study only: never copy them into a repository or page.
4. Give each proposal a household in one line ("a family with two school children"). It decides table size, storage
   and what lies about.

## 2. Why a room looks false

| Fault | Instead |
| --- | --- |
| Nothing smaller than a chair | The small things in section 4. This matters most |
| Showroom furniture: curved sofas, barrel chairs, block tables | A grey or beige corner, chaise or 3-seat sofa, an ordinary oak table |
| Everything in the same three paint colours | Mix: white ceiling and trim, wood floor, a neutral sofa, black details, steel, green plants, one or two accents in textiles |
| One accent wall | The whole room in one colour, or white throughout |
| Kitchen of base cupboards only | Wall cupboards or a shelf, a tall oven cupboard, tiles, hood, a worktop of another material, things on it |
| The same layout recoloured | Each proposal its own sofa kind and direction, dining table shape, kitchen plan, lamps and curtains |
| Loud colour in big surfaces | Strong colour on one large thing (kitchen fronts, sofa or one room), muted, the rest calm |

## 3. Room by room

- **Living:** sofa turned to the TV, 2.5 to 3.5 m from it, or at right angles with the chaise towards it. Low bench
  under a TV on the wall, 1.8 to 2.4 m wide. One armchair. Rug 1.6 x 2.3 to 2 x 3 m with the sofa's front legs on it.
  Coffee table 0.35 to 0.45 m from the sofa.
- **Dining:** table 1.4 to 2.2 m, or round 1.0 to 1.3 m. Spindle or upholstered chairs, 0.6 m of table edge each. A
  pendant low over the table, its lower edge about 0.6 m above the top.
- **Kitchen:** build it from `kitchen_unit` cabinets (base, wall, tall) so that oven, hob, sink and dishwasher have
  places. White or framed grey fronts are the most common; oak and one muted colour believable. Island only with
  1.0 m or more around it, otherwise a kitchen table.
- **Bedroom:** bed with a headboard against a wall, two small tables with lamps, bedding in two tones with a folded
  cover, longer curtains or a blind, a chest or wardrobe. 0.7 m of free floor beside the bed.
- **Hall:** hat shelf with coats, shoes, a mat, a mirror. **Child's room:** low storage with boxes, a round rug.
- **Terrace:** table with chairs, usually a sofa corner as well, a grill, pots by the door.
- **Differences:** Sweden: white walls, thin floor-length curtains, lamps and pots in the windows. Norway: warm
  grey-beige in the whole room, framed kitchens with an island. Denmark: white, oak kitchen, bare windows. Finland:
  light grey and white (few homes seen).

## 4. The small things

Per room at least five: 4 to 6 cushions in two or three colours and a throw on the sofa; 3 to 5 pots and a lamp on the
sills; a radiator under each window; books, candles or a plant on the coffee table and bench; coffee maker, kettle,
boards against the tiles, a jar and a fruit bowl in the kitchen; two or three framed pictures in a row, centre about
1.5 m up; one or two large plants by a window; a ceiling lamp in every room and a floor lamp by the sofa.

Look in `library/models` first. Draw what is missing as a house model.

## 5. Colours

- Use a real paint range, and keep code and name with the material (`paint: {vendor, code, name}`), read from the
  maker's own page. Names differ between countries.
- Balance a set of proposals: mostly calm (white, grey, beige, soft green), and one or two with more colour, so that
  the owner has something to compare.
- Two wood tones at most in a room. One metal for handles, rods and lamps. Appliances steel, black or white.
- Rugs, cushions and pictures in softened colours: clear red, orange or blue in a pattern takes over the picture.

## 6. Build, check, look

1. Work on a copy. Generate the changes from one script per set, so a correction reaches every proposal.
2. `hs query <house> violations` and `hs check <house>`: put right furniture in walls, doors and each other. Cushions on a sofa or a cloth
   on a table are meant to overlap. A log basket, plant or curtain in a door's way is not.
3. Quick pictures of **every** room with `hs preview --shot`, ceilings on. Look at each: which way the sofa faces,
   lamps hanging in the camera, a plant in front of the TV, a bare corner, rugs like platforms.
4. A `photo --fast` draft of each view before the full one. Move a lamp out of the way, not the room.
   Keep a ceiling lamp's light low in daylight: a strong one throws a hard shadow on the ceiling.
5. Put the proposals beside each other and beside the real pictures. If two look the same in grey, change the layout
   and not the colour.
6. Save each with `hs alt create`. The existing house does not change until the owner chooses.

**Good enough to show:** one realistic picture per proposal of the same view, the rest as quick pictures and a plan.
