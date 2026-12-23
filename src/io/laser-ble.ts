// Laser distance meter over Bluetooth LE: a SKELETON (#390). Nothing here talks to Bluetooth and nothing imports it:
// it only shows where a real adapter plugs into the `MeasureDevice` interface of src/core/measure.ts
// (`connect()` then `read()` -> {value, unit}); `MockLaser` there stays the adapter tests use.
//
// What a browser adapter does (Web Bluetooth, `navigator.bluetooth`, Chromium over HTTPS or localhost, always from a
// user gesture such as a "Connect laser" button):
//   1. connect():  const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
//                  const gatt = await dev.gatt!.connect();
//                  const ch = await (await gatt.getPrimaryService(SERVICE)).getCharacteristic(MEASUREMENT);
//                  await ch.startNotifications();  ch.addEventListener('characteristicvaluechanged', onValue);
//   2. read():     resolve with the next notification the person triggers by pressing the meter's button
//                  (reject after a timeout; reject on 'gattserverdisconnected', and let the caller call connect() again).
//   3. decode:     the DataView of the notification -> metres. Each vendor has its own service/characteristic UUIDs and
//                  frame layout (often a little-endian float or a uint32 in 0.1 mm / mm, sometimes with a unit byte and
//                  a checksum). That table is the part that needs a real meter to fill in; keep it data, one entry per
//                  model, so a new meter is a row and not a code change.
// The adapter hands back what the meter showed and its unit; `recordFromDevice` logs it with source "laser".
//
// Not done (remaining scope of #390): the real adapter and its vendor table, pairing UX, and a CLI path (Bun has no
// Web Bluetooth; a native adapter would need a BLE library, which this repo deliberately does not depend on).
import type { Unit } from '../core/units.ts';
import { MeasureError, type MeasureDevice } from '../core/measure.ts';

/** How one meter model reports a measurement. Fill in from a real device's documentation or a captured notification. */
export interface LaserProfile {
  name: string;
  service: string;          // GATT service UUID
  measurement: string;      // notifying characteristic UUID
  /** Turns one notification's bytes into a reading; null for a frame that is not a measurement (status, ack). */
  decode(frame: Uint8Array): { value: number; unit: Unit | 'm' } | null;
}

/** The piece a platform supplies: opens the link and yields notification frames. Web Bluetooth is one implementation. */
export interface BleLink {
  open(profile: LaserProfile): Promise<void>;
  /** Next notification frame; rejects on timeout or when the device disconnects. */
  nextFrame(timeoutMs: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

/** A MeasureDevice over any BleLink. With no link (the only way it is built today) it fails clearly instead of guessing. */
export class BleLaser implements MeasureDevice {
  constructor(private profile: LaserProfile, private link?: BleLink, private timeoutMs = 30_000) {}
  async connect() {
    if (!this.link) throw new MeasureError('laser: no Bluetooth link in this build (laser-ble.ts is a skeleton; use MockLaser or record by hand)');
    await this.link.open(this.profile);
  }
  async read() {
    if (!this.link) throw new MeasureError('laser: not connected');
    for (;;) {
      const r = this.profile.decode(await this.link.nextFrame(this.timeoutMs));
      if (r) return r;   // skip frames that are not a reading
    }
  }
}
