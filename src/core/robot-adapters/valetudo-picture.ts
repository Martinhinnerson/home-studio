// The map inside Valetudo's camera picture (#956): Valetudo gives Home Assistant a small PNG with the map's JSON, deflated,
// in a zTXt chunk named ValetudoMap; the same JSON deflated, without a picture, is its MQTT topic MapData/map-data. Read
// 2026-12-29: https://github.com/Hypfer/Valetudo/blob/master/backend/lib/mqtt/handles/MapNodeMqttHandle.js (PNG_WRAPPER)
//
// Bytes in, the map's attributes out, for valetudoMap(). NOT connected: Studio has no read of a camera's picture and none
// of MQTT, and opening one is the owner's choice. What each needs:
//   the picture  GET /api/camera_proxy/<camera> on Home Assistant with the user's sign-in, for the camera a track names;
//                in the card the address with its short-lived token (entity_picture), which must not be passed on
//   MQTT         the websocket command mqtt/subscribe, which Home Assistant gives to administrators only
//                (https://github.com/home-assistant/core/blob/dev/homeassistant/components/mqtt/__init__.py, websocket_subscribe);
//                these bytes arrive as Python writes them, "b'x\\x9c...'", and would have to be read back first
import type { Attrs } from './vacuum-map.ts';

export type PictureMap = { map: Attrs } | { problem: string };
/** A map is some 100 KB to a few MB as text; more than this is not one. */
const TEXT_CAP = 32e6;
const NAME = 'ValetudoMap';

async function inflate(data: Uint8Array): Promise<string | null> {
  try {
    const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(), text = new TextDecoder();
    let out = '', n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return out + text.decode();
      if ((n += value.length) > TEXT_CAP) { void reader.cancel(); return null; }
      out += text.decode(value, { stream: true });
    }
  } catch { return null; }                                           // cut off, or not deflated
}

/** The packed map in a PNG, or null when it has none. */
function chunk(b: Uint8Array): Uint8Array | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength), ascii = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  for (let at = 8; at + 12 <= b.length;) {
    const length = view.getUint32(at), data = at + 8;
    if (data + length + 4 > b.length) return null;
    // the name, a zero, and a zero for "deflate"
    if (ascii(at + 4, 4) === 'zTXt' && ascii(data, NAME.length) === NAME && b[data + NAME.length] === 0 && b[data + NAME.length + 1] === 0) return b.subarray(data + NAME.length + 2, data + length);
    at = data + length + 4;
  }
  return null;
}
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export async function valetudoFromBytes(b: Uint8Array): Promise<PictureMap> {
  const png = PNG.every((x, i) => b[i] === x), packed = png ? chunk(b) : b;
  if (!packed) return { problem: 'no map data in the picture' };
  const text = await inflate(packed);
  try {
    const map = text === null ? null : JSON.parse(text);
    if (map && typeof map === 'object' && Array.isArray(map.entities) && typeof map.pixelSize === 'number') return { map };
  } catch { /* not JSON */ }
  return { problem: 'the map data cannot be read' };
}
