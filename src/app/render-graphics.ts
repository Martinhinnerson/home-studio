// Render's Graphics menu (#108, #446): what each choice asks the viewer for, and the choice that matches what is really
// drawn (the viewer's rendering profiles, src/viewer/profiles.ts). Pure: no DOM, so tests import it directly.
// The editor's own 3D view does not use this: the heavier profiles only run in Render, by the user's choice.

import type { MountOptions, ProfileInfo } from '../viewer/contract.ts';

// `quality` is kept beside `profile`: it tells the viewer the host chose, so the card's own saved graphics stay out.
export const GRAPHICS = {
  Auto: { quality: 'auto', features: {} },
  Low: { quality: 'low', profile: 'draft', features: { ao: false } },
  Medium: { quality: 'high', profile: 'studio', features: { ao: false } },
  High: { quality: 'high', profile: 'studio', features: { ao: true } },
  Presentation: { quality: 'high', profile: 'presentation', features: { ao: true } },
} as const;
export type Graphics = keyof typeof GRAPHICS;

/** A saved choice; Auto for nothing or a name this version does not know. */
export const graphicsFrom = (value: string | null): Graphics => (value && Object.hasOwn(GRAPHICS, value) ? value as Graphics : 'Auto');

/** The mount() options for a choice. A chosen profile still steps down on a slow computer (Auto does that anyway). */
export function graphicsOptions(choice: Graphics): Pick<MountOptions, 'quality' | 'profile' | 'profileFallback' | 'features'> {
  const g = GRAPHICS[choice];
  return 'profile' in g ? { ...g, profileFallback: true } : { ...g };
}

/** The menu's word for the profile in use (studio is Medium or High: the same profile without or with soft shading). */
export function levelInUse(info: ProfileInfo, choice: Graphics): Exclude<Graphics, 'Auto'> {
  if (info.profile === 'draft') return 'Low';
  if (info.profile === 'presentation') return 'Presentation';
  return choice === 'Medium' ? 'Medium' : 'High';
}

/** Why the picture is below what was asked for: the computer is too slow, or cannot draw it at all; null: as asked. */
export function loweredBecause(info: ProfileInfo): 'slow' | 'unable' | null {
  if (!info.reason || info.profile === info.requested) return null;
  return /first frames/.test(info.reason) ? 'slow' : 'unable';
}
