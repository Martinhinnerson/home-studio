// Stills of cameras for Live (#969), for the box the viewer opens beside a camera (viewer/camera-layer.ts, which asks only
// while that box is open). On the local server: its one narrow read, GET /api/ha/camera. Inside Home Assistant: the address
// Home Assistant gives for the entity, on this page's own origin (viewer/camera-picture.ts). Nothing is kept here.
import { isCameraId, readPicture } from '../core/still.ts';
import type { CameraPictures } from '../viewer/contract.ts';
import { msg } from './i18n.ts';

// What the viewer's box and the text over a camera say; it looks them up in the same dictionaries (i18n.ts addWords).
msg('Motion'); msg('Someone is there'); msg('Sees something'); msg('Asking for the picture…'); msg('The camera gives no picture right now.');
msg('Camera pictures are not shown to guests.'); msg('Simulated: no camera is asked for a picture.'); msg('Pictures are not kept, so there is none of this moment.');
msg('No picture: these are not the current states.'); msg('Picture from {name}'); msg('Picture from {time}'); msg('Camera: {name}'); msg('Details');

export function devServerPictures(house: string, doFetch: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i)): CameraPictures {
  return {
    async still(entity, signal) {
      if (!isCameraId(entity)) return null;
      const r = await doFetch(`/api/ha/camera?${new URLSearchParams({ house, entity })}`, { signal, cache: 'no-store', redirect: 'error' });
      if (!r.ok) return null;
      const { type, bytes } = await readPicture(r);
      return new Blob([bytes], { type });
    },
  };
}
