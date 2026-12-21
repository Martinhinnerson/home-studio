// Fake adapters for HouseViewer v1 (src/viewer/contract.ts), for tests of the viewer and its hosts.
// No Home Assistant, no network, no timers: a test drives every change by hand.

import { actionAllowed, type Action, type ActionAdapter, type ActionResult, type ActionSpec, type EntityState,
  type Registry, type SourceStatus, type StateEvent, type StateMap, type StateSource } from './contract.ts';

/** A state object in HA's shape. `at` defaults to a fixed time so tests are deterministic. */
export function entityState(entity_id: string, state: string | number, attributes: Record<string, unknown> = {},
                            at = '2026-01-01T12:00:00.000Z'): EntityState {
  return { entity_id, state: String(state), attributes, last_changed: at, last_updated: at };
}

export class FakeStateSource implements StateSource {
  private states: Record<string, EntityState> = {};
  private subs = new Set<(e: StateEvent) => void>();
  private _status: SourceStatus;
  private reg: Registry;

  constructor(init: Record<string, EntityState> | EntityState[] = {}, opts: { status?: SourceStatus; registry?: Registry } = {}) {
    for (const s of Array.isArray(init) ? init : Object.values(init)) this.states[s.entity_id] = s;
    this._status = opts.status ?? 'simulated';
    this.reg = opts.registry ?? {};
  }

  get status(): SourceStatus { return this._status; }
  get listeners(): number { return this.subs.size; }

  snapshot(): StateMap { return Object.freeze({ ...this.states }); }
  registry(): Registry { return this.reg; }

  subscribe(cb: (e: StateEvent) => void): () => void {
    this.subs.add(cb);
    return () => { this.subs.delete(cb); };
  }

  /** Change one entity (state and, if given, attributes); emits one event. */
  set(entity_id: string, state: string | number, attributes?: Record<string, unknown>, at?: string): EntityState {
    const prev = this.states[entity_id];
    const s = entityState(entity_id, state, attributes ?? prev?.attributes ?? {}, at);
    this.states[entity_id] = s;
    this.emit({ [entity_id]: s }, []);
    return s;
  }

  remove(entity_id: string): void {
    if (!(entity_id in this.states)) return;
    delete this.states[entity_id];
    this.emit({}, [entity_id]);
  }

  setStatus(status: SourceStatus): void {
    if (status === this._status) return;
    this._status = status;
    this.emit({}, []);
  }

  private emit(changed: StateMap, removed: string[]): void {
    const e: StateEvent = { changed, removed, status: this._status };
    for (const cb of [...this.subs]) cb(e);
  }
}

/** Records every perform(). Refuses what `allowed` does not list and anything while its source (if
 *  given) is not live or simulated. `result` decides what an allowed call answers; a toggle or
 *  turn_on/turn_off of a done call is applied to the source, so a test sees the lamp change. */
export class FakeActionAdapter implements ActionAdapter {
  readonly calls: { action: Action; result: ActionResult }[] = [];
  result: ActionResult = 'done';

  constructor(readonly allowed: readonly ActionSpec[], private source?: FakeStateSource) {}

  async perform(action: Action): Promise<ActionResult> {
    let result: ActionResult = this.result;
    const st = this.source?.status;
    if (!actionAllowed(this.allowed, action)) result = 'denied';
    else if (st && st !== 'live' && st !== 'simulated') result = 'denied';
    this.calls.push({ action, result });
    if (result === 'done' && this.source) {
      const id = action.data.entity_id, cur = this.source.snapshot()[id];
      const next = action.service === 'turn_on' ? 'on' : action.service === 'turn_off' ? 'off'
        : action.service === 'toggle' ? (cur?.state === 'on' ? 'off' : 'on') : null;
      if (next) this.source.set(id, next, cur?.attributes);
    }
    return result;
  }
}
