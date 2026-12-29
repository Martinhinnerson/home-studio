// Refusals in Swedish (#484). The commands now say plain English themselves (OpError.message, with the exact refs in
// `detail` for agents), so English passes through unchanged. For Swedish the converted messages are matched here and
// replaced; a few refusals not yet converted (stairs, voids, roofs) are still reworded in both languages. One mapping,
// applied where text meets a person: the toast, the note and error tags beside the pointer, the message beside a field.
import { lang, msg, t } from './i18n.ts';

/** `sv`: the command's own message is already plain English, so only Swedish needs the mapping. */
const PLAIN: [RegExp, string, boolean?][] = [
  // walls
  [/^A wall is already there|is a duplicate of (segment \d|\S+\.walls\[)/, msg('A wall is already there'), true],
  [/already has a wall there|would lie on/, msg('A wall is already there')],
  [/^Two of the walls you are drawing are the same wall/, msg('Two of the walls you are drawing are the same wall'), true],
  [/^A wall needs two different points|with no length\.$|has zero length|would have zero length/, msg('A wall would have no length there'), true],
  [/^The wall cannot move that far|would move past the (far )?end of/, msg('The wall cannot move past the end of a wall joined to it'), true],
  [/^The wall is too short to cut/, msg('The wall is too short to cut'), true],
  [/^Cut the wall at least 5 cm/, msg('Cut the wall at least 5 cm from either end'), true],
  [/^Another wall already uses the name/, msg('Another wall already uses that name'), true],
  // doors and windows
  [/^overlaps the (window|door|opening)\b/i, msg('There is already a door or window there'), true],
  [/^That would make .* overlap another door or window|^It would overlap/, msg('There is already a door or window there'), true],
  [/^That would (push|put) |^A door or window would no longer fit in its wall|this would strand /, msg('A door or window would no longer fit in its wall'), true],
  [/up past the wall's top|above the wall's top|does not fit under the wall's top/, msg("A door or window would go up past the wall's top. Make it lower, or the wall higher."), true],
  [/^An outer wall goes up to the ceiling\. Draw/, msg('An outer wall goes up to the ceiling. Draw a low wall as an inner wall.'), true],
  [/^An outer wall goes up to the ceiling\. Take/, msg("An outer wall goes up to the ceiling. Take the wall's height away first."), true],
  [/^height is metres above the floor, at least/, msg('A wall is at least 10 cm high')],
  [/^the [\d.]+ m (window|door|opening) (ends |is wider than )|^It does not fit on that wall|: does not fit in the wall/i, msg('The door or window does not fit in the wall there'), true],
  [/^Cannot cut here|is across the cut at/, msg('A door or window is in the way of the cut. Move it first, or cut elsewhere.'), true],
  [/outline crosses itself/, msg('The outline crosses itself')],
  // rooms
  [/^room edges intersect|^overlapping room edges/, msg('The outline crosses itself')],
  [/room outline needs three points/, msg('A room needs at least three corners')],
  [/^That room is too small|^rect \d+ is too small/, msg('That is too small for a room'), true],
  [/^There is no room here: this spot is inside a solid block|^no room at .*inside a solid block/, msg('That is inside a solid block'), true],
  [/^There is no room here|^The walls round this spot are not closed|^no room at |^the walls round \[.*\] leak/, msg('The walls here do not close: no room to fill'), true],
  [/^There is already a room called|^room '.*' already exists/, msg('There is already a room with that name'), true],
  // stairs
  [/no room for (a flight|the flight)|leaves less than .* for the flights/, msg('The stair is too short for its landing or turn')],
  [/flights .* do not fit across its rect/, msg('The stair is too narrow for two flights of that width')],
  [/no room for the turn \(/, msg('The stair is too short for its turn')],
  [/would block the turn below/, msg('A spiral that turns more than once cannot be solid under the steps: it would block the way below')],
  [/a spiral stair needs steps at least 0\.4 m wide/, msg('A spiral stair needs steps at least 0.4 m wide: make it wider or its pole thinner')],
  [/a spiral stair is round: its rect must be a square/, msg('A spiral stair is round: its width and depth must be the same')],
  [/a spiral stair's railing is on its outer edge/, msg('A spiral stair has its railing on the outer edge')],
  [/steps must be a whole number, \d+ or more/, msg('The stair needs more steps')],
  [/^there is no floor above /, msg('There is no floor above this one')],
  [/at or above floor /, msg('The stair starts above the floor it should climb to')],
  // voids and hatches
  [/the rect must be more than 5 cm each way/, msg('The opening must be more than 5 cm each way')],
  [/each edge of the outline must run along x or y|edge along x or y/, msg('Every edge of the opening must be straight across or straight up')],
  [/^there is a void .* already/, msg('There is already a floor opening with that name')],
  // solid blocks (#223)
  [/The cut is outside the face/, msg('The cut is outside the face'), true],
  [/The cut is deeper than the block/, msg('The cut is deeper than the block there. Make it a hole to go all the way through'), true],
  [/A cut must be at least 1 cm each way/, msg('A cut must be at least 1 cm each way'), true],
  [/The cut overlaps another cut/, msg('The cut overlaps another cut'), true],
  [/The block would be thinner than 1 cm/, msg('The block would be thinner than 1 cm'), true],
  [/The outline would cross itself/, msg('The outline would cross itself'), true],
  [/The side next to it runs the same way/, msg('The side next to it runs the same way. Remove the extra corner first'), true],
  // chimneys through the floors (#859)
  [/The chimney would be thinner than 5 cm|^size is \[w, d\], more than 5 cm/, msg('A chimney must be more than 5 cm each way'), true],
  [/which the chimney would no longer go through/, msg('It has a fireplace opening on a floor it would no longer go through. Move or delete the opening first.')],
  [/a chimney has recesses in its sides only/, msg('A block with a hole through it or a cut in its top cannot become a chimney')],
  // a garden thing turned (#850)
  [/ cannot stay on (the same edge|its sides): /, msg('At that angle the steps or the railing cannot stay on the same edge. Turn it a degree more or less.'), true],
  [/^a railing on a stair follows its flight/, msg('A railing on a stair turns with the stair'), true],
  // roofs
  [/has no outer walls for the roof to rest on/, msg('There are no outer walls for the roof to rest on. Draw them first.')],
  [/\.windows\[\d+\]: the window .* does not fit/, msg('The roof window does not fit on the roof there')],
  [/\.dormers\[\d+\]: the dormer (.* does not fit|reaches )/, msg('The dormer does not fit on the roof there')],
  [/follows the walls under it: give it a rectangle/, msg('This roof follows the walls under it. Choose a rectangle under Covers in Properties to move or size it.')],
  [/\.joins: neither end of it lies under/, msg('One of these roofs runs into the other, and they would no longer meet')],
  [/: it cannot run into it/, msg('The roof is too high to run into the other one')],
  [/\.joins: (only a gable, hip or shed roof|a gambrel roof cannot|a roof along curved walls cannot)/, msg('Only a gable, hip or shed roof can run into another roof')],
  // a lean-to that continues another roof (#858)
  [/does not stand against an eaves side|, so it slopes down to the /, msg('A lean-to continues this roof, or is to: it has to stand against its eaves side')],
  [/a floor cannot be called 'site'|a floor id cannot start with @/, msg('That name cannot be used for a floor. Choose another.')],
  [/would come down to its floor before its low side/, msg('The lean-to would come down to its floor before its low side. Make it shallower, or the main roof less steep.')],
  [/^its pitch and eaves follow the roof it continues/, msg('Its pitch and eaves follow the roof it continues. Untick that first to set them.')],
  [/is marked confirmed, so it cannot follow/, msg('Its pitch or eaves are marked confirmed, so it cannot follow another roof')],
  [/\.continues: (only a shed roof|'.*'( is flat| follows curved walls| itself continues))/, msg('A lean-to continues this roof and needs its slope. Untick that on the lean-to first.')],
  // solar panels (#878)
  [/solar panels do not fit on the slope: .* below the break/, msg('The solar panels reach over the break in the roof. Use fewer rows, or lay them higher or lower.')],
  [/solar panels do not fit on the slope: .* up it, and there is room/, msg('There is no room for that many rows of solar panels there. Use fewer rows, or lay them lower down.')],
  [/solar panels do not fit on the slope: their lower edge/, msg('The solar panels come too near the eaves or the break. Lay them higher up.')],
  [/solar panels do not fit on the slope: they run/, msg('The solar panels come too near the end of the slope. Use fewer columns, or move them in.')],
  [/solar panels do not fit on the slope: .* a hip/, msg('The solar panels come too near the hip, where two slopes meet. Use fewer columns, or move them away from it.')],
  [/solar panels lie over or too near a roof window/, msg('A roof window is in the way of the solar panels')],
  [/solar panels lie over or too near a dormer/, msg('A dormer is in the way of the solar panels')],
  [/solar panels lie over or too near a chimney/, msg('A chimney is in the way of the solar panels')],
  [/another roof is in the way of the solar panels/, msg('Another roof is in the way of the solar panels')],
  [/solar panels lie over other solar panels/, msg('There are solar panels there already')],
  [/no slope facing . for solar panels|\.solar\[\d+\]: a shed roof has one slope/, msg('The roof has no slope on the side the solar panels lie on. Move or remove them first.')],
  [/flat roof.* no slope for solar panels/, msg('A flat roof has no slope for solar panels. Remove them first.')],
  [/takes no solar panels|takes no dormers, roof windows or solar panels|with dormers, roof windows or solar panels keeps to a rectangle/, msg('A roof along curved walls takes no dormers, roof windows or solar panels')],
  [/a shed roof has one slope/, msg('A shed roof has one slope. Move or remove the dormers and roof windows on the other side first.')],
  [/flat roof.* no slope for a (dormer|roof window)/, msg('A flat roof has no slope for dormers or roof windows. Remove them first.')],
  // the foundation's settings (#379)
  [/^(spacing|slab|wall) must be above 0$/, msg('Must be more than 0'), true],
  [/^(crawl|sill) must be at least 0$/, msg('Must be 0 or more'), true],
  [/^(slab|wall) must be at most 2 m$/, msg('At most 2 m'), true],
  // a confirmed measurement (core/certainty.ts)
  [/ is confirmed \(.*\); unlock to change|^Confirmed measurements would change/, msg('This would change a measurement marked confirmed (✓). It stays locked.'), true],
  // anything that went away under the person's hands
  [/^there is no (wall|opening|room|stair|void|roof|dormer)\b/, msg('That is no longer in the house')],
];

export function plainRefusal(message: string, swedish = lang === 'sv'): string {
  const hit = PLAIN.find(([re]) => re.test(message));
  return hit && (swedish || !hit[2]) ? t(hit[1]) : message;
}
