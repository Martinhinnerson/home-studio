// Are Home Assistant's real states there to show? Asked by Live, and by places that open with the house: so not in
// render-live.ts, which is fetched later (#985).
import { inPanel, request } from '../ha/panel-channel.ts';
import { t } from './i18n.ts';

/** What /api/ha/status says about Live: available with the instance address, or why not. */
export type HaAvailability = { ok: true; url: string } | { ok: false; why: string };

export async function haAvailability(doFetch: typeof fetch = fetch): Promise<HaAvailability> {
  // inside Home Assistant's panel (#658): Home Assistant itself, through the panel, when the panel can watch states
  if (inPanel()) {
    try {
      const f = await request<{ features?: string[] }>('features', {}, 10_000);
      if (f?.features?.includes('watch')) return { ok: true, url: location.origin };
    } catch { /* an older panel answers 'unknown request' */ }
    return { ok: false, why: t('Real states need a newer Home Studio integration in Home Assistant: update it.') };
  }
  try {
    const r = await doFetch('/api/ha/status', { cache: 'no-store' });
    if (!r.ok) return { ok: false, why: t('Home Assistant states show your real home. This version of the page has no connection to Home Assistant.') };
    const d: any = await r.json();
    if (!d?.configured || typeof d.url !== 'string') return { ok: false, why: t('Real states need a Home Assistant connection: set it up under Settings ▸ Home Assistant…') };
    return { ok: true, url: d.url };
  } catch {
    return { ok: false, why: t('Home Assistant states show your real home. This version of the page has no connection to Home Assistant.') };
  }
}
