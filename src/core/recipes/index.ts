// Reusable modelling recipes (P2, #311): a common job in one checked step. A recipe declares its parameters,
// prerequisites and what it creates, and plans ordinary edit operations, so undo, proposals and the editor
// all work with them. Pure: no files. The CLI (src/cli/recipe.ts) and other adapters call these functions.
//
//   recipeList() / recipeInfo(name)        what there is, and one recipe's declaration
//   planRecipe(text, name, params)         the ops, or a RecipeError (with candidates when ambiguous)
//   runRecipe(text, name, params)          plan, stage in memory, and report what is newly wrong
import { loadHouse } from '../index.ts';
import { healthReport, newSince, type HealthInput, type HealthIssue } from '../health.ts';
import { CommandError, stageCommands } from '../../app/commands.ts';
import { floorViolations } from '../../geom/violations.ts';
import { fail, parseParams, readHouse, roomsOf, type Recipe, type RecipePlan } from './common.ts';
import { bathroom } from './bathroom.ts';
import { kitchenCorner } from './corner.ts';
import { garage } from './garage.ts';
import { kitchenRun } from './kitchen.ts';
import { terrace } from './terrace.ts';
import { stairsRecipe } from './stairs.ts';

export { RecipeError, type Param, type Recipe, type RecipeCode, type RecipePlan } from './common.ts';

export const RECIPES: Recipe[] = [kitchenRun, kitchenCorner, bathroom, stairsRecipe, terrace, garage];

export const recipeList = () => RECIPES.map(r => ({ name: r.name, summary: r.summary }));

function recipe(name: string): Recipe {
  return RECIPES.find(r => r.name === name) ?? fail('not_found', `no recipe '${name}'. Recipes: ${RECIPES.map(r => r.name).join(', ')}`, recipeList());
}
export function recipeInfo(name: string) {
  const { plan: _, ...info } = recipe(name);
  return info;
}

export function planRecipe(text: string, name: string, params: Record<string, unknown> = {}): RecipePlan {
  const r = recipe(name);
  return r.plan(text, parseParams(r, params));
}

/** The geometry, clearance and load problems of a house text, as the health report words them. */
function issues(text: string) {
  const ctx = readHouse(text);
  const violations: NonNullable<HealthInput['violations']> = ctx.house.floors.map(f => {
    const items = [...f.furniture.map(item => ({ item, kind: 'furniture' as const })), ...f.devices.map(item => ({ item, kind: 'device' as const }))];
    return { floor: f.id, ...floorViolations(ctx.scene(f), f, items, roomsOf(ctx.house, f.id)) };
  });
  return healthReport({ warnings: loadHouse(text, { lenient: true }).warnings, violations });
}

export interface RecipeRun extends RecipePlan {
  changes: Record<string, unknown>[];
  warnings: string[];
  /** clearance, geometry and load problems the ops would add */
  problems: Pick<HealthIssue, 'severity' | 'code' | 'message' | 'ids'>[];
  /** the file's text with the ops applied */
  text: string;
}

export function runRecipe(text: string, name: string, params: Record<string, unknown> = {}): RecipeRun {
  const plan = planRecipe(text, name, params);
  let staged;
  try { staged = stageCommands(text, plan.ops, false); }
  catch (e) {
    if (e instanceof CommandError) return fail('impossible', `op ${e.index} (${plan.ops[e.index]?.op}) fails: ${e.message}`);
    throw e;
  }
  const after = staged.document.toString();
  const before = issues(text);
  const problems = newSince(issues(after), before.issues.map(i => i.id)).issues.map(({ severity, code, message, ids }) => ({ severity, code, message, ids }));
  return { ...plan, changes: staged.changes, warnings: staged.warnings, problems, text: after };
}
