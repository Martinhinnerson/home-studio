// HouseViewer v1 (#78): the House3D card's renderer, extracted. `mount(el, opts)` shows a house.glb +
// twin.json pair in `el`, keeps it in step with a StateSource, sends taps through an ActionAdapter and
// asks its host for dialogs and navigation with `request` events. See docs/viewer-contract.md.
//
// Built for ha-house3d with `bun run build:viewer` (out/viewer/house-viewer.js, three external).

import { VIEWER_API, ViewerError, type ActionAdapter, type CameraState, type HouseViewer, type HTMLElementLike,
  type MountOptions, type StateSource, type TwinLayer, type ViewerEvents, type ViewerModule } from './contract.ts';
import { HouseCore, internals } from './core.ts';
import { BareHost } from './host.ts';
import { CORE_NAMES, HOST_NAMES } from './host-names.ts';
import { addWords, languageFromHass, setLanguage } from './i18n.ts';

export const apiVersion = VIEWER_API;
export const version = '1.4.0';   // 1.2: site.terrain (#159); 1.3: floor build-up lifted apart (#37); 1.4: twin layers (#242)

/** MountOptions plus the card's extension: `host`, the object that owns HOST_NAMES (section 6 of the doc). */
type MountExt = MountOptions & { host?: object };

class Viewer implements HouseViewer {
  readonly apiVersion = VIEWER_API;
  readonly ready: Promise<void>;
  /** The ported card (extension point for ha-house3d's panels; not part of v1). */
  readonly core: any;
  private gone = false;

  constructor(el: HTMLElementLike, opts: MountExt) {
    if (!opts || !opts.model || !opts.model.glbUrl || !(opts.model.twinUrl || opts.model.twin)) {
      throw new ViewerError('load', 'mount() needs model.glbUrl and model.twinUrl or model.twin');
    }
    if (opts.language) setLanguage(opts.language);
    const host = opts.host ?? new BareHost(el as unknown as HTMLElement, opts);
    const core = (this.core = new (HouseCore as any)(el, opts, host));
    this.ready = core._readyP;
    core._setStates(opts.states ?? null);
    core._start().catch((err: unknown) => core._fail('internal', err));
  }

  private live(): void { if (this.gone) throw new ViewerError('disposed', 'this viewer was disposed'); }

  getCamera(): CameraState { this.live(); return this.core._getCam(); }
  setCamera(c: Partial<CameraState>, opts: { animate?: boolean } = {}): void { this.live(); this.core._setCam(c, !!opts.animate); }
  setFloor(floor: string): void {
    this.live();
    const k = this.core;
    if (k._ready && (floor === 'outdoor' || floor === 'all' || (k._floors && k._floors[floor]))) k._setFloor(floor);
    else if (!k._ready) k._floor = floor;
  }
  setStates(src: StateSource | null): void { this.live(); this.core._setStates(src); }
  setActions(a: ActionAdapter | null): void { this.live(); this.core._actions = a; }
  setLayers(layers: readonly TwinLayer[]): void { this.live(); this.core.setLayers(layers); }
  getLayers(): TwinLayer[] { this.live(); return this.core.layers(); }
  on<K extends keyof ViewerEvents>(type: K, cb: (e: ViewerEvents[K]) => void): () => void {
    this.live();
    const m: Map<string, Set<(e: unknown) => void>> = this.core._events;
    if (!m.has(type)) m.set(type, new Set());
    m.get(type)!.add(cb as (e: unknown) => void);
    return () => { const s = m.get(type); if (s) { s.delete(cb as (e: unknown) => void); if (!s.size) m.delete(type); } };
  }
  invalidate(): void { this.live(); this.core._shadowDirty = true; this.core._invalidate(); }
  dispose(): void { if (this.gone) return; this.gone = true; this.core.dispose(); }
}

export function mount(el: HTMLElementLike, opts: MountOptions): HouseViewer {
  return new Viewer(el, opts as MountExt);
}

/** Not part of HouseViewer v1: what ha-house3d's card needs to stay the viewer's host (docs section 6). */
export const ext = { HOST_NAMES, CORE_NAMES, internals, addWords, languageFromHass, setLanguage };

const mod: ViewerModule = { apiVersion, version, mount };
export default mod;
