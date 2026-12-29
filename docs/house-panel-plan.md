# The House tab: what is in it, and a proposal (#868)

Status: accepted by the owner 2026-12-29 as recommended (the window; Check the house in Studies; houses only on Whole plot and Roof). Built in the steps below: 1 to 5 are done. **Areas** (#882), which came after the table, is a report and is in Studies beside Quantities; where a floor's own measurements come from is last in This floor. Read from the code, not measured on screen; "how often" is a judgement, not a count of use.

## The short answer

Keep the House tab for the floor, roof or plot on show, and move what is set once into a window, **House settings**, with search at the top and categories at the left, as in VS Code. Lists of things move to **Contents**, and what the editor works out moves to **Studies**. Nothing is removed that cannot be reached elsewhere.

- There are **42 sections**: a floor can show 34, the roof level 15, the whole plot 23. Many show only when the house has something for them.
- On the ground floor of the small villa there are about 140 controls with every fold open, nearly 60 of them in *Components and styles*.
- After the move: **16** sections stay in the tab (as at most 6 blocks), **15** go to the window, **7** to Contents, **3** to Studies, and 1 (measurements) is split between tab and window.

## Inventory

Level: F floor, R roof, P whole plot. Kind: S setting, A action, I information, L list to go to, R report. Controls: without list rows unless said; n = one per thing.

| # | Section today | Level | Controls | Used | Kind | Also in | Goes to |
|---|---|---|---|---|---|---|---|
| 1 | Name of the house | F | 1 | once | S | Search | Window: General |
| 2 | Next steps | F | 0–4 | at first | A | the tools | Stays |
| 3 | Language of the house file | F R P | 1 | once | S | Search | Window: General |
| 4 | Usual sizes | F R P | 10 | seldom | S | "From the house" links in Properties | Window: Usual sizes |
| 5 | Plot and ground (grade, extent, centre) | F R P | 7 | once | S | Search | Window: Plot |
| 6 | Place on map, neighbours | F R P | about 13 | once | S, A | Show and Live link to it | Window: Place on map |
| 7 | Kept rules | F | n | seldom | L | Properties of the door or window | Window: Rules and limits |
| 8 | Houses on the plot | F R P | n, 1–8 for the open one | often on the plot | L, A | floor list, Contents | Stays on R and P; off F |
| 9 | Houses you are trying | F R P | 1 + n × up to 7 | in periods | L, A | Search | Stays on R and P; off F |
| 10 | Check the house, Design rules… | F R P | 2 + n | now and then | R, S | Studies has a row that leads here | Studies; the rules to the window |
| 11 | Links to Home Assistant | F | 0 + n × 2–3 | when broken | R, A | – | Window; a line in the tab |
| 12 | Alternatives and designs | F R P | 2 + n × up to 7 | often in periods | L, A | the line over the drawing | Stays |
| 13 | Designs of one building | F P | 1 + n × 6 | in periods | L, A | 12 links to it | Stays, inside 12 |
| 14 | Measurements, measuring session | F R P | 1 + floor's sources | in periods | R, A | Search | Session stays; the figures to General |
| 15 | Renovation and timeline… | F R P | 1 | seldom | R | – | Studies |
| 16 | Quantities… | F R P | 1 | now and then | R | – | Studies |
| 17 | Walk round and link… | F R P | 1 | seldom | A | also inside 23 | Stays |
| 18 | Wishes… | F R P | 1 | often for some | L, A | a line in Tasks | Stays |
| 19 | Files the house uses… | F R P | 1 | seldom | R, A | – | Window: General |
| 20 | Rooms with areas | F | 1 per room | very often | L | Contents (without areas) | Stays, first |
| 21 | Collections | F P | 2 + n × 3–6 | now and then | L, A | Search | Contents |
| 22 | Components and styles | F | 2 + n × about 11 | seldom | S | picked in Properties | Window: Components and styles |
| 23 | Not linked to Home Assistant | F | n | in periods | R, A | 11, Walk round | Window: Home Assistant |
| 24 | Inventory | F | n | seldom | L | Properties of the thing | Contents |
| 25 | Circuits | F | 1 + n × 4 | seldom | L, S | Properties of an electrical point | Contents |
| 26 | House and ground: Sit on ground, Pad | F, lowest | 2 | once | A | – | Window: Ground |
| 27 | Foundation | F, lowest | 1–10 | once | S, R | – | Window: Ground |
| 28 | Gap to the floor above | F | 1 | when wrong | R, A | – | Stays, as "Needs a look" |
| 29 | Sizes on this floor | F | 9 | now and then | S | – | Stays, in "This floor" |
| 30 | Settings for this floor, move, delete | F | about 12 | now and then | S, A | Search | Stays, in "This floor" |
| 31 | Properties, links & notes | F | about 4 | seldom | S | same in Properties | Stays, in "This floor" |
| 32 | Floor build-up | F | 1 + 5 per layer | seldom | S | a room's own in Properties | Stays, in "This floor" |
| 33 | Walls against other floors | F | 1–2 | seldom | A | Search, Properties of a wall | Stays, in "This floor" |
| 34 | Add a floor above | F | 1–3 | seldom | A | Search | Stays, in "This floor" |
| 35 | Roofs | R | 1 per roof | often | L | Contents | Stays, first |
| 36 | Garden features, ramps | P | n | now and then | L | Contents | Removed; a line leads to Contents |
| 37 | Property line, survey points | P | 3 + n sides | once | S, A | Property line tool (not survey points) | Window: Plot |
| 38 | Limits on what may be built | P | 1 + 2n | seldom | S, R | – | Window: Rules and limits |
| 39 | Plantings | P | n | seldom | L | Contents | Removed, as 36 |
| 40 | Ground: slope, corners, heights file | P | 8–11 | once | S, A | Terrain tool makes points and lines | Window: Ground |
| 41 | Points and lines of the ground | P | n | seldom | L | nowhere: not in Contents or Search | Contents, added there first |
| 42 | Things outdoors | P | n (87 in the villa) | now and then | L | Contents | Removed, as 36 |

Why it is hard: settings done once lie between things used daily; the order follows when each was built; This house, Plot and ground, Ground and House and ground sound alike; and the same section can be at another height, or missing, at another level.

## How others do it

- **[VS Code](https://code.visualstudio.com/docs/configure/settings)**: a search field over the settings, groups at the left with Commonly Used first, a mark on what is changed, `@modified` as a filter, a window over the editor, changes at once, and user settings apart from the project's. We take all but the filter: our dot for "set here" is enough for ten sizes.
- **[SketchUp](https://help.sketchup.com/en/sketchup-ipad/model-info-panel)**: Model Info holds what applies to the whole model (units, location, statistics) with the panes at the left, apart from the drawing's panels.
- **[Sweet Home 3D](https://www.sweethome3d.com/userGuide.jsp)**: a level is changed in a dialog opened from the level itself; preferences are a dialog of their own.
- **[Revit](https://help.autodesk.com/view/RVT/2024/ENU/?guid=GUID-EB9706CA-CE7E-4C80-9081-6A8F5A3D9A2F)**: Project Information is a dialog. All four keep whole-model settings out of the panel used while drawing. (Read in the public help or its search extracts; the programs were not tried.)

## Recommended: a House settings window

**The tab** begins with the house's name and the button **House settings…**, then:
- *Floor*: Next steps or **Needs a look** (one line each for broken links and a gap between floors, only when there is one), **Rooms**, **This floor** (one fold: height and level first, then 29–34), **Alternatives and designs**, and the buttons Measuring session, Walk round and link, Wishes.
- *Roof*: Roofs, Houses on the plot, Houses you are trying, Alternatives and designs, the buttons. *Whole plot*: the same without Roofs, and one line, "Garden: 7 areas and lines, 24 things", to Contents.
- *Several buildings*: the tab is about the building on show; the window about the whole house file. Only Foundation and Building and ground are per building, so they get a choice of building there, starting at the one on show.

**The window** has eight categories: General · Usual sizes · Components and styles · Place on map · Plot and property line · Ground and foundation · Rules and limits · Home Assistant. A change applies at once and is one undo step, as today; there is no Save. What needs the drawing (Pick on the plan, Line up with the map, Edit the property line) closes the window. While an alternative is shown, what cannot be changed is grey with the reason, as today. The gear's **Settings** stays for this browser (theme, units, keys, the address of Home Assistant); it gets one row that opens House settings.

**Search.** No second search. Ctrl/⌘+K finds every section and, new, every field in the window, with its place at the right. The window's field uses the same matching and the same words, shows only the window's rows, and ends with **Search everything**. Rooms and things are found as today.

**390 px.** The window fills the screen: first the search and the categories, then one category with **‹ Back**. The House sheet has the same short list as on a computer.

**Swedish.** The tab is **Hus**, the window **Husets inställningar**; the gear stays **Inställningar**. The longest category, *Komponenter och stilar*, fits the 215 px column by estimate; to be checked on screen.

**Keyboard.** The search field has the focus on opening (not on a phone); arrows, Home and End move between categories; Tab goes on to the fields and stays in the window; Escape clears the search, then closes and gives the focus back; Ctrl/⌘+Z works. No key of its own: browsers keep Ctrl/⌘+, for themselves.

**Links.** The section ids in `SECTIONS` (`command-panels.ts`) stay. Each gets a place (tab, window and category, Contents, Studies) and `openSection` goes there, so Studies, Show, Live, the check and Search keep working. Two links go round it today and must be moved onto it: `goToPlace` in `main.ts` and the Next steps button in `panel-house.ts`. The `data-house-more` marks go along with their sections.

**What gets worse.** The window covers the drawing, so the ground cannot be watched while its slope is typed. Settings are one click further away. People who know today's places must look again (Search says the new one). The check's results leave the House tab, whose count moves to Studies. Contents gets longer. At least 42 browser test files open the House tab or one of its folds, and those that use a moved one must change.

## Alternative: the index inside the panel

The House tab itself gets the eight categories as rows under what is used daily; a row opens its page in the panel, with ‹ Back. The drawing stays in view and it is cheaper to build, but 320 px is narrow for components, place and foundation, and only one column is seen at a time. Choose it if watching the drawing while setting matters more than overview.

## Steps, each landed by itself

1. **The window with the simple settings** (1, 3, 4, 5, 6, 19, the figures of 14), `openSection` with places, phone layout, and one test helper that opens a section by id. *Check*: every id in `SECTIONS` opens and gets the focus from Search, at 1440 and 390 px; Show's link to Place on map works from every level; an edit there is one undo step; the sections are gone from the tab.
2. **The rest of the settings** (7, 11, 22, 23, 26, 27, 37, 38, 40, Design rules…). *Check*: with two buildings, the foundation of the chosen one is changed and no other; picking on the plan and coming back works; nothing is in both places.
3. **Lists to Contents, results to Studies** (21, 24, 25, 41; 10, 15, 16), and 36, 39, 42 removed. *Check*: points and lines of the ground are in Contents and Search before the old list goes; Add selection to a collection works; check results stay beside the drawing until the next check; the count shows on Studies.
4. **The short tab**: the new order, This floor, Needs a look, houses only on roof and plot. *Check*: at most six blocks at each level in the small villa, and at 1440 × 900 all are seen without scrolling on its ground floor with the folds closed.
5. **Fields in Search**, the window's search field, and the docs and Swedish words. *Check*: "door width", "dörrbredd", "norr" and "fuse" each give the right row first; the word tables in `test/search-words.ts` say so.

## Questions for the owner

1. A window over the drawing (recommended), or pages inside the panel with the drawing in view?
2. May **Check the house** and its results move from the House tab to Studies?
3. On a floor, is it right that Houses on the plot is only at Whole plot and Roof?
