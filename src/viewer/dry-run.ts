// Dry run (#407): while on, no device command leaves the viewer. Stored per browser; `?dry_run=1` or a host's
// `dryRun: true` pins it on (the switch is then disabled). Pure helpers; the one guard is HouseCore._perform.
export const DRY_RUN_KEY = 'home-studio-dry-run';

export interface DryRunState { on: boolean; pinned: boolean }

/** Pinned by the host option or by `dry_run=1|true|on` in the URL query; otherwise this browser's stored choice. */
export function dryRunState(opt: boolean | undefined, search: string, stored: string | null): DryRunState {
  const q = new URLSearchParams(search).get('dry_run');
  const pinned = opt === true || (q != null && /^(1|true|on|yes)$/i.test(q));
  return { pinned, on: pinned || stored === 'on' };
}

/** What an action would carry besides its entity: "rgb_color 255, 0, 64"; '' for nothing (#965). */
export const actionDetail = (data: Record<string, unknown>): string =>
  Object.entries(data).filter(([k, v]) => k !== 'entity_id' && v !== undefined).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(', ') : String(v)}`).join('; ');

/** "Dry run: no command sent (light.turn_on light.x)" */
export function dryRunNote(a: { domain: string; service: string; data: { entity_id: string } }): string {
  const more = actionDetail(a.data);
  return `Dry run: no command sent (${a.domain}.${a.service} ${a.data.entity_id}${more ? `: ${more}` : ''})`;
}

/** The guard: a dry run answers 'dry-run' and never reaches the adapter. */
export function guardAction<A extends { domain: string; service: string; data: { entity_id: string } }, R>(
  dry: boolean, a: A, send: () => Promise<R>): Promise<R | 'dry-run'> {
  return dry ? Promise.resolve('dry-run' as const) : send();
}
