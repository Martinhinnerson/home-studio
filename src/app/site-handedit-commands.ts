// Editing the site by hand from the Ctrl/⌘+K box (#771): level an area (the Terrain tool drawing a pad at the ground's
// height), level the ground under the selected area, and the selected ramp's ground profile. Each does what its button
// does; the names to search by are in command-list.ts, the places in command-places.ts.
import type { AddCommand } from './command-list.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { groundProfile } from './ground-profile.ts';
import { t } from './i18n.ts';
import { levelArea } from './tool-terrain.ts';

export function siteHandCommands(ed: Editor, add: AddCommand): void {
  add('level-area', t('Tools'), t('Level an area…'), () => levelArea(ed), { needs: { level: 'site', view: 'plan' } });
  const s = ed.selection, path = s?.path ?? [];
  const area = path[0] === 'site' && path[1] === 'features' && typeof path[2] === 'number' && ed.house?.site.features?.[path[2]]?.shape === 'area' ? path[2] : -1;
  add('level-here', t('Selection'), t('Level here: flat ground under the selected area'), () => {
    let src = '';
    if (ed.edit((d) => { src = String((applyCommands(d, [{ op: 'terrain.level', feature: `site.features[${area}]` } as EditCommand])[0] as any)?.src ?? ''); }) && src) ed.select(ed.selectionFrom({ src }));
  }, { reason: area >= 0 ? '' : t('Select a paving, lawn, terrace or other area first') });
  const ramp = path[0] === 'site' && path[1] === 'ramps' && typeof path[2] === 'number' ? ed.house?.site.ramps?.[path[2]] : undefined;
  add('ramp-profile', t('Selection'), t('Ground profile along the ramp'), () => groundProfile(ed).open(ramp!.points.map((p) => [p[0], p[1]])),
    { reason: ramp ? '' : t('Select a ramp first') });
}
