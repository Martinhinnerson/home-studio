// The browser side of controlling bound Home Assistant devices (task #82): the viewer contract's
// ActionAdapter over the dev server's /api/ha/control endpoints. Until `enable` succeeds, `allowed` is empty
// and perform() answers 'denied' without any request. The grant lives in this object's memory only: a reload
// forgets it, and nothing here stores, queues or retries a command. The server has the last word.

import type { Action, ActionAdapter, ActionResult, ActionSpec } from '../viewer/contract.ts';
import { actionOf } from '../ha/light-control.ts';
import type { Answer, RobotGrant } from '../ha/control.ts';
import type { RobotAsk } from '../ha/robot-control.ts';
import { t } from './i18n.ts';

export interface HaActionsOptions { base?: string; fetch?: typeof fetch; waitMs?: number }
export type EnableResult = { ok: true; instance: string; expiresInMs: number } | { ok: false; error: string };
/** What the enable dialog shows before control is asked for: may it be enabled here, on which instance, and if not, why. */
export interface ControlInfo { available: boolean; instance?: string; why?: string }

/** What became of asking a robot (#958). `code`: why nothing was sent, or 'error': sent, and answered with an error. */
export interface RobotResult { outcome: ActionResult; code?: Answer['code'] }
export const NO_ROBOTS: RobotGrant = Object.freeze({ on: false, entities: [], areas: [] }) as RobotGrant;

export interface HaActions extends ActionAdapter {
  /** Robots in this session: off until `allowRobots(true)`. `perform` never asks one for anything. */
  readonly robots: RobotGrant;
  allowRobots(on: boolean): Promise<boolean>;
  robot(a: RobotAsk): Promise<RobotResult>;
  readonly enabled: boolean;
  /** the instance the controls would act on (known after a status read or enable) */
  readonly instance: string | null;
  /** Opt in for this house. `confirm` is the instance address as the person typed it. */
  enable(house: string, confirm: string): Promise<EnableResult>;
  disable(): Promise<void>;
  /** Re-reads the server's status: a session that expired there is dropped here. */
  refresh(house: string): Promise<void>;
  /** Before the enable dialog: may control be enabled for this house, and on which instance? */
  info(house: string): Promise<ControlInfo>;
  /** Called when the allowed list changes. */
  onChange(cb: () => void): () => void;
}

/** A robot's action as POST /api/ha/control/robot takes it. */
export const robotAction = (a: RobotAsk): Record<string, unknown> => ({ ...a.data, kind: `${a.domain}.${a.service}`, ...(a.confirmed ? { confirmed: true } : {}) });

const TIMEOUT_GRACE_MS = 8000;      // the server waits 5 s for HA; a page that hears nothing by then gives up too

export function createHaActions(o: HaActionsOptions = {}): HaActions {
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const base = o.base ?? '';
  const listeners = new Set<() => void>();
  let grant: string | null = null, allowed: ActionSpec[] = [], instance: string | null = null, robots = NO_ROBOTS;
  const changed = () => { for (const cb of [...listeners]) { try { cb(); } catch { /* the listener's own error */ } } };
  const reset = () => { if (grant || allowed.length) { grant = null; allowed = []; robots = NO_ROBOTS; changed(); } };
  const post = (path: string, body: unknown, ms = TIMEOUT_GRACE_MS) => doFetch(`${base}/api/ha/control/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(ms),
  });

  return {
    get allowed() { return allowed; },
    get enabled() { return !!grant; },
    get instance() { return instance; },
    get robots() { return robots; },
    async allowRobots(on) {
      const g = grant;
      if (!g) return false;
      if (!on) { robots = { ...robots, on: false }; changed(); }        // off here at once, whatever the server answers
      try {
        const d: any = await (await post('robots', { grant: g, on })).json();
        if (g !== grant) return false;
        robots = d.robots ?? NO_ROBOTS;
        changed();
        return d.ok === true;
      } catch { return false; }
    },
    async robot(a) {
      if (!grant || !robots.on) return { outcome: 'denied', code: grant ? 'off' : 'ended' };
      try {
        const res = await post('robot', { grant, action: robotAction(a), id: globalThis.crypto.randomUUID() }, o.waitMs ?? TIMEOUT_GRACE_MS);
        const d: any = await res.json().catch(() => ({}));
        if (d.outcome === 'done' || d.outcome === 'timeout') return { outcome: d.outcome };
        if (d.code === 'ended') reset();
        return { outcome: 'denied', code: d.code };
      } catch { return { outcome: 'timeout' }; }      // sent, no answer: never retried
    },
    async enable(house, confirm) {
      try {
        const res = await post('enable', { house, confirm });
        const d: any = await res.json().catch(() => ({}));
        if (!res.ok || typeof d.grant !== 'string') return { ok: false, error: String(d.error ?? t('the server answered {status}', { status: res.status })) };
        grant = d.grant; instance = String(d.instance ?? ''); allowed = d.allowed ?? []; robots = d.robots ?? NO_ROBOTS;
        changed();
        return { ok: true, instance, expiresInMs: Number(d.expiresInMs) || 0 };
      } catch { return { ok: false, error: t('the editor server did not answer') }; }
    },
    async disable() {
      const g = grant;
      reset();
      if (g) { try { await post('disable', { grant: g }); } catch { /* the session ends by itself when idle */ } }
    },
    async refresh(house) {
      try {
        const res = await doFetch(`${base}/api/ha/control?${new URLSearchParams({ house })}`, { headers: grant ? { 'x-control-grant': grant } : {}, cache: 'no-store' });
        const d: any = await res.json().catch(() => ({}));
        if (typeof d.instance === 'string') instance = d.instance;
        if (grant && !d.enabled) reset(); else if (grant && d.robots) robots = d.robots;
      } catch { /* unknown: leave it; perform() asks the server anyway */ }
    },
    async info(house) {
      let d: any;
      try { d = await (await doFetch(`${base}/api/ha/control?${new URLSearchParams({ house })}`, { cache: 'no-store' })).json(); }
      catch { return { available: false, why: t('The dev server did not answer.') }; }
      const instance = typeof d?.instance === 'string' ? d.instance : undefined;
      if (d?.available) return { available: true, instance };
      return { available: false, instance, why: instance === undefined ? t('The dev server did not answer.') : t('The dev server has no house "{house}" open with bound lights, so nothing here can be controlled.', { house }) };
    },
    onChange(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    async perform(a: Action): Promise<ActionResult> {
      if (!grant) return 'denied';
      const action = actionOf(a);
      const id = globalThis.crypto.randomUUID();
      try {
        const res = await post('perform', { grant, action, id }, o.waitMs ?? TIMEOUT_GRACE_MS);
        const d: any = await res.json().catch(() => ({}));
        if (d.outcome === 'done' || d.outcome === 'timeout') return d.outcome;
        if (d.outcome === 'denied' && /session|enabled/.test(String(d.reason ?? ''))) reset();   // the server ended it: show controls off
        return 'denied';
      } catch { return 'timeout'; }      // sent, no answer: never retried
    },
  };
}
