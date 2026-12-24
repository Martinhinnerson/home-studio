import { describe, expect, test } from 'bun:test';
import { GRAPHICS, graphicsFrom, graphicsOptions, levelInUse, loweredBecause } from '../src/app/render-graphics.ts';
import { PROFILES, firstFramesVerdict, fitCaps, profileName } from '../src/viewer/profiles.ts';
import type { ProfileInfo } from '../src/viewer/contract.ts';

const info = (profile: ProfileInfo['profile'], requested = profile, reason: string | null = null): ProfileInfo =>
  ({ profile, requested, reason, firstFrameMs: null, firstFramesMs: null });

describe('Render graphics choices (#446)', () => {
  test('a saved choice from before still works; anything else is Auto', () => {
    for (const v of ['Auto', 'Low', 'Medium', 'High', 'Presentation'] as const) expect(graphicsFrom(v)).toBe(v);
    for (const v of [null, '', 'Ultra', 'toString']) expect(graphicsFrom(v)).toBe('Auto');
  });
  test('each choice asks for its profile; Auto leaves it to the viewer', () => {
    expect(graphicsOptions('Auto')).toEqual({ quality: 'auto', features: {} });
    expect(graphicsOptions('Low').profile).toBe('draft');
    expect(graphicsOptions('Medium')).toMatchObject({ profile: 'studio', features: { ao: false }, profileFallback: true });
    expect(graphicsOptions('High')).toMatchObject({ profile: 'studio', features: { ao: true } });
    expect(graphicsOptions('Presentation').profile).toBe('presentation');
    for (const g of Object.values(GRAPHICS)) if ('profile' in g) expect(profileName(g.profile)).toBe(g.profile);
    expect(PROFILES.presentation.pixelBudget).toBeGreaterThan(PROFILES.studio.pixelBudget);
  });
  test('the choice that matches what is drawn, and why it was lowered', () => {
    expect(levelInUse(info('studio'), 'Medium')).toBe('Medium');
    expect(levelInUse(info('studio'), 'Auto')).toBe('High');
    expect(levelInUse(info('draft', 'studio'), 'High')).toBe('Low');
    expect(levelInUse(info('presentation'), 'Presentation')).toBe('Presentation');
    expect(loweredBecause(info('studio'))).toBeNull();
    // the viewer's own reasons
    expect(loweredBecause(info('draft', 'studio', firstFramesVerdict('studio', 500)))).toBe('slow');
    const caps = fitCaps('presentation', { maxTextureSize: 2048, floatTargets: true });
    expect(loweredBecause(info(caps.profile, caps.requested, caps.reason))).toBe('unable');
  });
});
