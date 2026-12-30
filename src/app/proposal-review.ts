// Review of one agent proposal inside the editor (#236, #275). The chat dock shows the card this returns; this file owns
// how a proposal is checked against the draft as it is now, which groups can be accepted, and the accept itself.
//
//   assess(text, proposal)      bind it to the draft: as made, rechecked (rebased) onto later edits, or with conflicts
//   stageChosen(text, a, ids)   stage the chosen groups: what changes, bindings, confirmed measurements (#362)
//   healthOf(text, staged)      new and resolved geometry, clearance and load issues
//   proposalCard(ed, proposal)  the card: Accept all or the chosen groups as one undo step, Reject
//
// Accepting changes the unsaved draft only: it never saves, publishes or calls Home Assistant. Every string that came
// from the model (titles, reason, ids, values, messages) reaches the page through text nodes only.
import type { Editor, Selection } from './editor.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { HouseDocument } from './document.ts';
import {
  droppedRefs, healthChange, ProposalError, recheckProposal, stageProposal,
  type BindingRef, type GroupCheck, type ObjectChange, type Proposal, type ProposalReview, type StagedProposal,
} from './proposals.ts';
import { certaintyCheck, parseUnlock, type CertaintyResult, type Unlock } from '../core/certainty.ts';
import { healthReport, type HealthInput, type HealthReport } from '../core/health.ts';
import { loadHouse } from '../core/index.ts';
import { readHouse, roomsOf } from '../core/recipes/common.ts';
import { floorViolations } from '../geom/violations.ts';
import { revisionOf } from '../core/sha256.ts';
import { plainRefusal } from './refusals.ts';
import { groupPictures, type Pictures } from './proposal-pictures.ts';
import { lang, msg, t, tn } from './i18n.ts';
import { loadPaint, paintReady } from '#paint';

// ---- revisions -------------------------------------------------------------------------------------------------

export { revisionOf };

// ---- checking against the draft --------------------------------------------------------------------------------

export interface Conflict { group: string; message: string; /** refused because a confirmed measurement would change (#362) */ confirmed: boolean }
export interface Assessment {
  revision: string;
  /** the draft is not the one the agent saw */
  stale: boolean;
  /** bound to this draft (rebased when stale); holds only the groups that still apply */
  proposal: Proposal;
  /** per group, when rechecked: references followed to their new place, targets changed since */
  checks: GroupCheck[];
  conflicts: Conflict[];
  /** the groups that can be accepted now */
  usable: string[];
  /** nothing applies (the reason) */
  error?: string;
}
const isConfirmed = (m: string) => /\bis confirmed\b|[Cc]onfirmed measurements/.test(m);

/** Binds a proposal to the draft text. Groups that no longer apply (and those that require them) become conflicts; the
 *  rest stay acceptable. Never retargets a reference: it follows its own object or the group fails. */
export function assess(text: string, original: Proposal): Assessment {
  const revision = revisionOf(text), all = original.groups.map((g) => g.id);
  if (revision === original.revision) return { revision, stale: false, proposal: original, checks: [], conflicts: [], usable: all };
  const pick = (ids: string[]): Proposal => ({ ...original, groups: original.groups.filter((g) => ids.includes(g.id)), pins: Object.fromEntries(ids.map((id) => [id, original.pins[id]])) });
  const r = recheckProposal(text, revision, original);
  const conflicts = r.groups.filter((g) => !g.ok).map((g) => ({ group: g.id, message: g.error?.message ?? msg('no longer applies'), confirmed: isConfirmed(g.error?.message ?? '') }));
  const base = { revision, stale: true, checks: r.groups, conflicts };
  if (r.ok) return { ...base, proposal: r.proposal!, usable: all };
  const ok = r.groups.filter((g) => g.ok).map((g) => g.id);
  if (r.error || !ok.length) return { ...base, proposal: original, usable: [], error: r.error?.message ?? msg('no group applies to the draft as it is now') };
  const again = recheckProposal(text, revision, pick(ok));
  if (!again.ok) return { ...base, proposal: original, usable: [], error: again.error?.message ?? msg('the remaining groups no longer apply together') };
  return { ...base, proposal: again.proposal!, usable: ok };
}

/** The groups a choice really needs: ticking one ticks what it requires, unticking one unticks what requires it. */
export function toggleGroup(p: Pick<Proposal, 'groups'>, chosen: readonly string[], id: string, on: boolean): string[] {
  const set = new Set(chosen);
  const req = (x: string) => { if (set.has(x) && x !== id) return; set.add(x); p.groups.find((g) => g.id === x)?.requires.forEach(req); };
  const drop = (x: string) => { set.delete(x); for (const g of p.groups) if (g.requires.includes(x) && set.has(g.id)) drop(g.id); };
  if (on) req(id); else drop(id);
  return p.groups.map((g) => g.id).filter((g) => set.has(g));
}

export interface Staged {
  staged: StagedProposal;
  /** Home Assistant bindings that would go without a replacement: accepting needs an explicit tick */
  dropped: BindingRef[];
  /** confirmed measurements the proposal unlocks (changes, or takes the mark off) and ones that go with a deleted object */
  certainty: Pick<CertaintyResult, 'unlocked' | 'deleted'>;
}
export type StageResult = { ok: true; value: Staged } | { ok: false; code: string; message: string; confirmed: boolean };

/** Stages the chosen groups on the draft. Nothing in the editor changes. */
export function stageChosen(text: string, a: Assessment, chosen: readonly string[]): StageResult {
  if (!chosen.length) return { ok: false, code: 'invalid_input', message: msg('choose at least one group'), confirmed: false };
  try {
    const all = a.proposal.groups.length === chosen.length;
    const staged = stageProposal(text, a.revision, a.proposal, all ? undefined : chosen);
    const unlocks: Unlock[] = [];
    for (const c of staged.ops as Record<string, any>[]) if (c.op === 'unlock') for (const q of [c.quantities].flat()) { try { unlocks.push(parseUnlock(q, c.reconfirm === true)); } catch { /* the edit refused it already */ } }
    const { unlocked, deleted } = certaintyCheck(HouseDocument.parse(text).raw(), staged.document.raw(), unlocks);
    return { ok: true, value: { staged, dropped: droppedRefs(staged.review), certainty: { unlocked, deleted: deleted.filter((d) => d.confirmed.length) } } };
  } catch (e) {
    if (!(e instanceof ProposalError)) throw e;
    return { ok: false, code: e.code, message: e.message, confirmed: isConfirmed(e.message) };
  }
}

/** Geometry, clearance and load problems of a house text, as the health report words them (no assets or HA here). */
function problems(text: string): HealthReport {
  const ctx = readHouse(text);
  const violations: NonNullable<HealthInput['violations']> = ctx.house.floors.map((f) => {
    const items = [...f.furniture.map((item) => ({ item, kind: 'furniture' as const })), ...f.devices.map((item) => ({ item, kind: 'device' as const }))];
    return { floor: f.id, ...floorViolations(ctx.scene(f), f, items, roomsOf(ctx.house, f.id), ctx.house) };
  });
  return healthReport({ warnings: loadHouse(text, { lenient: true }).warnings, violations });
}
/** New and resolved issues if the staged groups were accepted. */
export function healthOf(text: string, staged: StagedProposal): NonNullable<ProposalReview['health']> {
  return healthChange(staged, problems(text), problems(staged.text));
}

/** Applies staged groups to the editor's draft as one undo step. The result must be exactly the staged text. */
export function acceptStaged(ed: Editor, staged: StagedProposal): { ok: true } | { ok: false; message: string } {
  if (!ed.doc) return { ok: false, message: msg('no house is open') };
  const ok = ed.edit((d) => {
    applyCommands(d, staged.ops as EditCommand[]);
    if (d.toString() !== staged.text) throw new Error(t('the draft would not become what was reviewed. Nothing was changed'));
  });
  return ok ? { ok: true } : { ok: false, message: ed.refusal || msg('the editor refused the change') };
}

/** The editor selection for a changed object, in the draft as it is now; null when it is not there. */
export function selectionFor(ed: Editor, c: Pick<ObjectChange, 'id' | 'kind' | 'floor'>): Selection | null {
  const doc = ed.doc;
  if (!doc) return null;
  const at = (src: string) => { try { return ed.selectionFrom({ src }); } catch { return null; } };
  if (doc.findItem(c.id)) return ed.selectionFrom({ uid: c.id });
  if (/[.[]/.test(c.id)) { const s = at(c.id); if (s) return s; }
  const raw = ed.raw, same = (e: any) => e && (e.id === c.id || (c.kind === 'rooms' && String(e.key) === c.id));
  for (const f of raw.floors ?? []) {
    if (c.floor && String(f?.id) !== c.floor) continue;
    const list = f?.[c.kind];
    if (Array.isArray(list)) { const i = list.findIndex(same); if (i >= 0) return at(`${f.id}.${c.kind}[${i}]`); }
    if (c.kind === 'openings') for (const [wi, w] of (f?.walls ?? []).entries()) {
      const j = (w?.openings ?? []).findIndex(same);
      if (j >= 0) return ed.openingSel(`${f.id}.walls[${wi}]`, j);
    }
  }
  return null;
}

// ---- the card ------------------------------------------------------------------------------------------------

const CSS = `
.proposal-card { --pr-pad: 10px; border: 1px solid var(--line, #ccd); border-radius: 10px; background: var(--surface, #fff); color: var(--fg, #1c2a22); padding: var(--pr-pad); font-size: 13px; line-height: 1.4; display: flex; flex-direction: column; gap: 8px; overflow-wrap: anywhere; min-width: 0; }
.proposal-card h3 { margin: 0; font-size: 14px; }
.proposal-card .pr-by, .proposal-card small, .proposal-card .pr-note { color: var(--muted, #5b665f); font-size: 12px; }
.proposal-card p { margin: 0; }
.proposal-card .pr-status { border-radius: 6px; padding: 4px 8px; background: var(--soft, #e2eee7); }
.proposal-card .pr-status:empty { display: none; }
.proposal-card[data-state=stale] .pr-status, .proposal-card[data-state=conflict] .pr-status { background: color-mix(in srgb, var(--warn, #a15c00) 14%, transparent); color: var(--warn, #a15c00); }
.proposal-card[data-state=rejected] { opacity: .75; }
.proposal-card ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.proposal-card .pr-groups label { display: flex; gap: 6px; align-items: baseline; }
.proposal-card .pr-groups li.bad label { color: var(--muted, #5b665f); text-decoration: line-through; }
.proposal-card .pr-bad, .proposal-card .pr-lost, .proposal-card .pr-error { color: var(--danger, #b3261e); }
.proposal-card .pr-warn { color: var(--warn, #a15c00); }
.proposal-card .pr-good { color: var(--accent-text, #155745); }
.proposal-card details > summary { cursor: pointer; font-weight: 600; }
.proposal-card details > ul { margin-top: 4px; }
.proposal-card .pr-obj { display: flex; flex-wrap: wrap; gap: 2px 6px; align-items: baseline; }
.proposal-card .pr-kind { font-size: 11px; border-radius: 4px; padding: 0 4px; background: var(--btn, #eef1ee); }
.proposal-card .pr-kind.added { background: color-mix(in srgb, var(--accent-text, #155745) 18%, transparent); } .proposal-card .pr-kind.removed { background: color-mix(in srgb, var(--danger, #b3261e) 18%, transparent); }
.proposal-card .pr-fields { flex-basis: 100%; display: grid; grid-template-columns: minmax(4em, max-content) 1fr; gap: 0 6px; font-size: 12px; margin: 0; }
.proposal-card .pr-fields dt { color: var(--muted, #5b665f); } .proposal-card .pr-fields dd { margin: 0; font-family: ui-monospace, monospace; }
.proposal-card .pr-fields del { color: var(--danger, #b3261e); } .proposal-card .pr-fields ins { text-decoration: none; color: var(--accent-text, #155745); }
.proposal-card button.pr-link { background: none; border: 0; padding: 0; color: var(--link, #1769e0); cursor: pointer; font: inherit; text-decoration: underline; text-align: left; }
.proposal-card button.pr-link:disabled { color: inherit; text-decoration: none; cursor: default; }
.proposal-card .pr-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.proposal-card .pr-actions button { padding: 5px 10px; border-radius: 6px; border: 1px solid var(--line, #ccd); background: var(--btn, #eef1ee); color: inherit; cursor: pointer; }
.proposal-card .pr-actions button.pr-accept { background: var(--btn-on, #1d6e53); color: var(--on-accent, #fff); border-color: transparent; }
.proposal-card .pr-actions button:disabled { opacity: .5; cursor: default; }
.proposal-card .pr-drop { display: flex; gap: 6px; align-items: baseline; }
`;
function ensureStyle(): void {
  if (document.getElementById('proposal-review-css')) return;
  const s = document.createElement('style');
  s.id = 'proposal-review-css';
  s.textContent = CSS;
  document.head.append(s);
}

/** An element; strings become text nodes (never HTML). */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (string | Node | null | false | undefined)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k !== null && k !== false && k !== undefined) e.append(k);
  return e;
}
/** A reason as the page shows it: this file's own are translated, the edit commands' refusals by refusals.ts. */
const why = (message: string) => (lang === 'en' ? message : plainRefusal(t(message)));
const CHANGES: Record<string, string> = { added: msg('added'), changed: msg('changed'), removed: msg('removed') };
const KINDS: Record<string, string> = {
  walls: msg('walls|kind'), openings: msg('openings|kind'), rooms: msg('rooms|kind'), furniture: msg('furniture|kind'), devices: msg('devices|kind'),
  stairs: msg('stairs|kind'), roofs: msg('roofs|kind'), materials: msg('materials|kind'), floors: msg('floors|kind'), house: msg('house|kind'),
};
const show = (v: unknown): string => {
  if (v === null || v === undefined) return '—';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 90 ? s.slice(0, 87) + '…' : s;
};

export interface CardOptions {
  /** show a changed object (switch floor, select, fit); the default selects it */
  goTo?: (s: Selection) => void;
}
type State = 'open' | 'stale' | 'conflict' | 'accepted' | 'rejected';

/** The review card of one proposal. It follows the draft: an edit made meanwhile marks it stale and rechecks it.
 *  Fires `proposal-accepted` {groups, proposal} and `proposal-rejected` {proposal} (bubbling) on itself. */
export function proposalCard(ed: Editor, proposal: Proposal, opts: CardOptions = {}): HTMLElement {
  if (typeof document !== 'undefined') ensureStyle();
  const card = el('section', { class: 'proposal-card', 'aria-label': t('Proposal') });
  card.dataset.proposal = proposal.id;
  let text = '', a: Assessment | null = null, chosen: string[] = [], wanted = proposal.groups.map((g) => g.id), stage: StageResult | null = null;
  let state: State = 'open', dropOk = false, note = '', health: Staged['staged']['review']['health'] | 'pending' | 'failed' = 'pending';
  let accepted: { groups: string[]; before: string; after: string } | null = null;
  let basis = '';                                  // the draft the assessment (and its pictures) was made on
  let pictures: Pictures | null = null;            // #650
  let healthTimer: ReturnType<typeof setTimeout> | undefined, recheckTimer: ReturnType<typeof setTimeout> | undefined;
  const goTo = opts.goTo ?? ((s: Selection) => ed.select(s));

  const restage = () => {
    stage = a && a.usable.length ? stageChosen(text, a, chosen) : null;
    dropOk = false;
    health = 'pending';
    clearTimeout(healthTimer);
    const s = stage;
    if (s?.ok) healthTimer = setTimeout(() => {
      if (stage !== s) return;
      try { health = healthOf(text, s.value.staged); } catch { health = 'failed'; }
      render();
    }, 0);
  };
  const check = () => {
    if (!ed.doc) return;
    if (card.isConnected) card.dataset.mounted = '1';
    const now = ed.doc.toString();
    if (now === text && a) return;
    text = now;
    if (state === 'rejected') return render();
    if (state === 'accepted' && accepted) {
      if (text === accepted.before) { state = 'open'; accepted = null; note = t('Undone. You can accept it again.'); }
      else return render();
    }
    basis = text;
    try { a = assess(text, proposal); } catch (e) { a = { revision: '', stale: true, proposal, checks: [], conflicts: [], usable: [], error: (e as Error).message }; }
    chosen = a.usable.filter((g) => wanted.includes(g));
    state = a.error || a.conflicts.length ? 'conflict' : a.stale ? 'stale' : 'open';
    restage();
    render();
  };

  const listener = (what: string) => {
    if (what !== 'doc') return;
    if (card.dataset.mounted && !card.isConnected) { ed.off(listener); pictures?.close(); return; }
    if (card.isConnected) card.dataset.mounted = '1';
    clearTimeout(recheckTimer);
    recheckTimer = setTimeout(check, 120);
  };
  ed.on(listener);
  // `paint` is fetched when it is needed (#1004): checked again once it is here
  if (!paintReady() && proposal.groups.some((g) => g.ops.some((o) => o.op === 'paint'))) void loadPaint().then(() => { a = null; check(); }, () => { /* the card says so */ });

  const accept = () => {
    if (!stage?.ok || state === 'accepted' || state === 'rejected') return;
    if (stage.value.dropped.length && !dropOk) return;
    // the draft may have changed since the last check: never apply what was not reviewed
    if (ed.doc?.toString() !== text) { check(); return; }
    const before = text, result = acceptStaged(ed, stage.value.staged);
    if (!result.ok) { note = t('Not accepted: {why}', { why: why(result.message) }); return render(); }
    accepted = { groups: stage.value.staged.groups, before, after: ed.doc!.toString() };
    text = accepted.after;
    state = 'accepted';
    note = '';
    render();
    card.dispatchEvent(new CustomEvent('proposal-accepted', { bubbles: true, detail: { groups: accepted.groups, proposal } }));
  };
  const reject = () => {
    if (state === 'accepted') return;
    state = 'rejected';
    render();
    card.dispatchEvent(new CustomEvent('proposal-rejected', { bubbles: true, detail: { proposal } }));
  };
  const undo = () => {
    if (!accepted || ed.doc?.toString() !== accepted.after) return;
    ed.undo();
    clearTimeout(recheckTimer);
    check();
  };

  function render(): void {
    card.dataset.state = state;
    const groups = proposal.groups, usable = new Set(a?.usable ?? []);
    const staged = stage?.ok ? stage.value : null, review = staged?.staged.review;
    const head = el('header', {},
      el('h3', {}, proposal.title),
      el('div', { class: 'pr-by' }, [proposal.by ? t('by {name}', { name: proposal.by }) : t('Proposal'), tn(groups.length, '{n} group', '{n} groups'), review ? tn(review.objects.length, '{n} change', '{n} changes') : ''].filter(Boolean).join(' · ')));
    const status = el('div', { class: 'pr-status', role: 'status' });
    const n = accepted?.groups.length ?? 0;
    status.textContent =
      state === 'accepted' ? (n === groups.length ? t('Accepted all groups into the draft as one undo step. Not saved.') : tn(n, 'Accepted {n} group into the draft as one undo step. Not saved.', 'Accepted {n} groups into the draft as one undo step. Not saved.'))
        + (text !== accepted?.after ? ' ' + t('The draft has changed since.') : '')
      : state === 'rejected' ? t('Rejected. The draft was not changed.')
      : a?.error ? t('This no longer applies to the draft: {why}', { why: why(a.error) })
      : state === 'conflict' ? tn(a!.conflicts.length, 'The draft changed since this was proposed. {n} group no longer applies; the others were rechecked.', 'The draft changed since this was proposed. {n} groups no longer apply; the others were rechecked.')
      : state === 'stale' ? t('The draft changed since this was proposed. Rechecked: every group still applies.')
      : note;
    if (note && state !== 'open') status.textContent += ` ${note}`;

    const decided = state === 'accepted' || state === 'rejected';
    const groupList = el('ul', { class: 'pr-groups' });
    for (const g of groups) {
      const conflict = a?.conflicts.find((c) => c.group === g.id), ok = usable.has(g.id);
      const box = el('input', { type: 'checkbox', 'data-group': g.id });
      box.checked = decided ? !!accepted?.groups.includes(g.id) : chosen.includes(g.id);
      box.disabled = decided || !ok;
      box.onchange = () => { wanted = toggleGroup(proposal, wanted, g.id, box.checked); chosen = wanted.filter((x) => usable.has(x)); restage(); render(); };
      const followed = a?.checks.find((c) => c.id === g.id)?.followed;
      groupList.append(el('li', { class: ok ? '' : 'bad' },
        el('label', {}, box, el('span', {}, g.title), el('small', {}, tn(g.ops.length, '{n} edit', '{n} edits') + (g.requires.length ? ' · ' + t('needs {groups}', { groups: g.requires.join(', ') }) : ''))),
        conflict && el('div', { class: conflict.confirmed ? 'pr-bad pr-confirmed' : 'pr-bad' }, conflict.confirmed ? t('Confirmed measurement: {why}', { why: why(conflict.message) }) : t('Conflict: {why}', { why: why(conflict.message) })),
        followed?.length ? el('small', {}, t('Followed: {list}', { list: followed.map((f) => `${f.from} → ${f.to}`).join(', ') })) : null,
        ok && a ? (pictures ??= groupPictures()).of(a.revision, basis, a.proposal, g.id, groups.length <= 4) : null));
    }

    const body: (Node | null)[] = [];
    if (stage && !stage.ok) body.push(el('p', { class: stage.confirmed ? 'pr-error pr-confirmed' : 'pr-error' }, stage.confirmed ? t('Refused, a confirmed measurement would change: {why}', { why: why(stage.message) }) : t('Cannot apply: {why}', { why: why(stage.message) })));
    if (review) {
      const list = el('ul', {});
      const shown: Selection[] = [];
      for (const c of review.objects.slice(0, 40)) {
        const target = state === 'accepted' || c.change !== 'added' ? selectionFor(ed, c) : null;
        if (target) shown.push(target);
        const link = el('button', { type: 'button', class: 'pr-link', title: target ? t('Show on the plan') : t('Not in the draft yet') }, c.id);
        link.disabled = !target;
        link.onclick = () => { if (target) goTo(target); };
        const fields = c.fields ? el('dl', { class: 'pr-fields' }, ...Object.entries(c.fields).slice(0, 12).flatMap(([k, [from, to]]) => [el('dt', {}, k), el('dd', {}, el('del', {}, show(from)), ' → ', el('ins', {}, show(to)))])) : null;
        list.append(el('li', { class: 'pr-obj', 'data-object': c.id }, el('span', { class: `pr-kind ${c.change}` }, CHANGES[c.change] ? t(CHANGES[c.change]!) : c.change), link,
          el('small', {}, [c.kind && KINDS[c.kind] ? t(KINDS[c.kind]!) : c.kind, c.floor].filter(Boolean).join(' · ') + (groups.length > 1 && c.groups.length ? ` · ${c.groups.join(', ')}` : '')), fields));
      }
      if (review.objects.length > 40) list.append(el('li', {}, el('small', {}, t('and {n} more', { n: review.objects.length - 40 }))));
      const all = el('button', { type: 'button', class: 'pr-link pr-show-all' }, t('Select them on the plan'));
      all.disabled = !shown.length;
      all.onclick = () => { goTo(shown[0]); ed.select(shown[0], shown.slice(1)); };
      body.push(el('details', { class: 'pr-changes', ...(review.objects.length <= 8 ? { open: '' } : {}) }, el('summary', {}, t('What changes ({n})', { n: review.objects.length })), list, shown.length > 1 ? all : null));

      const { lost, added, kept, renamed } = review.refs;
      if (lost.length || added.length || renamed.length || kept.length) {
        const refs = el('ul', {});
        for (const l of lost) refs.append(el('li', { class: l.to ? 'pr-warn' : 'pr-lost' }, l.to ? t('Home Assistant: {ref} replaced by {to} ({at})', { ref: l.ref, to: l.to, at: l.at }) : t('Home Assistant binding removed: {ref} ({at})', { ref: l.ref, at: l.at })));
        for (const x of added) refs.append(el('li', { class: 'pr-good' }, t('Home Assistant binding added: {ref} ({at})', { ref: x.ref, at: x.at })));
        if (kept.length) refs.append(el('li', {}, el('small', {}, tn(kept.length, '{n} binding kept on changed objects: {list}', '{n} bindings kept on changed objects: {list}', { list: kept.map((k) => k.ref).join(', ') }))));
        for (const r of renamed.slice(0, 10)) refs.append(el('li', {}, el('small', {}, t('Reference renamed: {from} → {to}', { from: r.from, to: r.to }))));
        if (renamed.length > 10) refs.append(el('li', {}, el('small', {}, t('and {n} more renamed', { n: renamed.length - 10 }))));
        body.push(el('details', { class: 'pr-refs', ...(lost.length ? { open: '' } : {}) }, el('summary', {}, lost.length ? t('References and bindings ({n} lost)', { n: lost.length }) : t('References and bindings')), refs));
      }
      const { unlocked, deleted } = staged!.certainty;
      if (unlocked.length || deleted.length) {
        const c = el('ul', { class: 'pr-certainty' });
        for (const u of unlocked) c.append(el('li', { class: 'pr-warn' }, u.now === 'confirmed' ? t('Unlocks confirmed {id} {quantity}: {from} → {to} (stays confirmed)', { id: u.id, quantity: u.quantity, from: u.from, to: u.to }) : t('Unlocks confirmed {id} {quantity}: {from} → {to} (becomes unmarked)', { id: u.id, quantity: u.quantity, from: u.from, to: u.to })));
        for (const d of deleted) c.append(el('li', { class: 'pr-warn' }, t('Deletes {id}, measured and confirmed: {list}', { id: d.id, list: d.confirmed.join(', ') })));
        body.push(el('div', { class: 'pr-confirmed' }, el('strong', {}, t('Confirmed measurements')), c));
      }
      const h = health;
      const hb = el('details', { class: 'pr-health' });
      if (h === 'pending') hb.append(el('summary', {}, t('Health: checking…')));
      else if (h === 'failed' || !h) hb.append(el('summary', {}, t('Health: could not be checked')));
      else {
        hb.append(el('summary', {}, tn(h.new.length, 'Health: {n} new issue, {resolved} resolved', 'Health: {n} new issues, {resolved} resolved', { resolved: h.resolved.length })));
        const ul = el('ul', {});
        for (const i of h.new.slice(0, 12)) ul.append(el('li', { class: i.severity === 'error' ? 'pr-bad' : 'pr-warn' }, t('New: {what}', { what: i.message })));
        for (const i of h.resolved.slice(0, 12)) ul.append(el('li', { class: 'pr-good' }, t('Resolved: {what}', { what: i.message })));
        hb.append(ul);
        if (h.new.length) hb.open = true;
      }
      body.push(hb);
    }

    const actions = el('div', { class: 'pr-actions' });
    if (!decided) {
      if (staged?.dropped.length) {
        const tick = el('input', { type: 'checkbox', class: 'pr-drop-ok' });
        tick.checked = dropOk;
        tick.onchange = () => { dropOk = tick.checked; render(); };
        body.push(el('label', { class: 'pr-drop pr-lost' }, tick, tn(staged.dropped.length, 'Remove {n} Home Assistant binding: {list}', 'Remove {n} Home Assistant bindings: {list}', { list: staged.dropped.map((d) => d.ref).join(', ') })));
      }
      const all = chosen.length === a?.proposal.groups.length && chosen.length === groups.length;
      const acc = el('button', { type: 'button', class: 'pr-accept' }, all ? t('Accept all') : tn(chosen.length, 'Accept {n} group', 'Accept {n} groups'));
      acc.disabled = !staged || (!!staged.dropped.length && !dropOk);
      acc.onclick = accept;
      const rej = el('button', { type: 'button', class: 'pr-reject' }, t('Reject'));
      rej.onclick = reject;
      actions.append(acc, rej);
    } else if (state === 'accepted') {
      const u = el('button', { type: 'button', class: 'pr-undo' }, t('Undo'));
      u.disabled = ed.doc?.toString() !== accepted?.after;
      u.onclick = undo;
      actions.append(u);
    }
    card.replaceChildren(head, el('p', { class: 'pr-reason' }, proposal.reason), status, groupList, ...body.filter(Boolean) as Node[], actions,
      decided ? '' : el('p', { class: 'pr-note' }, t('Accepting changes the unsaved draft as one undo step. Nothing is saved or published.')));
  }

  check();
  if (!a) render();
  return card;
}
