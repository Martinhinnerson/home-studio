// Conversations of the editor chat (#274). Each one has a private temporary folder: house/house.yaml is the draft as the
// page sent it with the latest message (replaced every turn), house/.home-studio/proposals holds what the agent proposed.
// A turn writes the draft, runs the provider, and streams AgentEvents; proposals stored during the turn against this
// turn's revision are sent as they appear. Older proposals stay in the folder bound to their older revision: the agent
// sees them as stale, and only re-sends one if it rebases it onto the new draft. Nothing here logs a message or a draft.
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseProposal } from '../app/proposals.ts';
import { parse as parseYaml } from 'yaml';
import { syncAssets, type Copied } from './assets.ts';
import { parsePhotos, photoBytes, photoContext, photoProblems } from './photos.ts';
import { AgentFailure, type Provider, type ProviderEvent } from './provider.ts';
import { LIMITS, type AgentEvent, type AgentInfo, type ChatContext, type ChatRequest, type ProposalDecision, type ProviderId, type ProviderInfo, type TurnLimit } from './protocol.ts';

export const CONVERSATION = /^[a-z0-9-]{8,64}$/;
const FOLDER = /^home-studio-chat-(\d+)-[A-Za-z0-9]+$/;
const VIEWS = ['plan', '3d', 'site'] as const;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const bad = (message: string): never => { throw new AgentFailure('invalid_input', message); };
const text = (v: unknown, field: string, max: number) => (typeof v === 'string' && v.length <= max ? v : bad(`${field} is text of at most ${max} characters`));

/** Checks a POST /api/agent/chat body; unknown fields are refused, so nothing is sent that the page did not show. */
export function parseChatRequest(v: unknown, providers: readonly ProviderId[]): ChatRequest {
  if (!isObj(v)) return bad('expected {provider, conversation, message, draft: {text}, context?, house?, decisions?, photos?, model?, limit?}');
  for (const k of Object.keys(v)) if (!['provider', 'conversation', 'message', 'draft', 'context', 'house', 'decisions', 'photos', 'model', 'limit'].includes(k)) bad(`unknown field '${k}'`);
  if (!providers.includes(v.provider)) bad(`provider is one of ${providers.join(', ') || '(none)'}`);
  if (typeof v.conversation !== 'string' || !CONVERSATION.test(v.conversation)) bad('conversation is 8 to 64 of a-z, 0-9 and -');
  const message = text(v.message, 'message', LIMITS.message);
  if (!message.trim()) bad('write a message');
  if (!isObj(v.draft) || Object.keys(v.draft).some((k) => k !== 'text')) bad('draft is {text}');
  const draft = { text: text(v.draft.text, 'draft', LIMITS.draft) };
  const out: ChatRequest = { provider: v.provider, conversation: v.conversation, message, draft };
  if (v.context !== undefined) {
    const c = v.context;
    if (!isObj(c)) bad('context is {view?, floor?, selection?}');
    for (const k of Object.keys(c)) if (!['view', 'floor', 'selection'].includes(k)) bad(`context has no field '${k}'`);
    const ctx: ChatContext = {};
    if (c.view !== undefined) ctx.view = VIEWS.includes(c.view) ? c.view : bad(`view is one of ${VIEWS.join(', ')}`);
    if (c.floor !== undefined) ctx.floor = text(c.floor, 'floor', 100);
    if (c.selection !== undefined) {
      if (!Array.isArray(c.selection) || c.selection.length > LIMITS.selection) bad(`selection is a list of at most ${LIMITS.selection}`);
      ctx.selection = c.selection.map((r: unknown) => {
        if (!isObj(r) || Object.keys(r).some((k) => !['kind', 'id', 'label'].includes(k))) return bad('a selection entry is {kind, id, label}');
        return { kind: text(r.kind, 'kind', 40), id: text(r.id, 'id', 200), label: text(r.label, 'label', 200) };
      });
    }
    out.context = ctx;
  }
  if (v.house !== undefined) out.house = text(v.house, 'house', 200);
  if (v.photos !== undefined) out.photos = parsePhotos(v.photos);
  if (v.model !== undefined) out.model = text(v.model, 'model', 100);
  if (v.limit !== undefined) out.limit = parseLimit(v.limit);
  if (v.decisions !== undefined) {
    if (!Array.isArray(v.decisions) || v.decisions.length > LIMITS.decisions) bad(`decisions is a list of at most ${LIMITS.decisions}`);
    out.decisions = v.decisions.map((d: unknown): ProposalDecision => {
      if (!isObj(d) || Object.keys(d).some((k) => !['id', 'decision', 'groups'].includes(k))) return bad('a decision is {id, decision, groups?}');
      if (!['accepted', 'rejected', 'undone'].includes(d.decision)) bad('decision is accepted, rejected or undone');
      if (d.groups !== undefined && (!Array.isArray(d.groups) || d.groups.length > LIMITS.decisions)) bad('groups is a list');
      return { id: text(d.id, 'id', 200), decision: d.decision as ProposalDecision['decision'], ...(d.groups ? { groups: d.groups.map((g: unknown) => text(g, 'group', 200)) } : {}) };
    });
  }
  return out;
}

function parseLimit(v: unknown): TurnLimit {
  if (!isObj(v) || Object.keys(v).length !== 1) return bad('limit is {usd} or {tokens}');
  const within = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && n >= min && n <= max;
  if ('usd' in v) return within(v.usd, LIMITS.minUsd, LIMITS.maxUsd) ? { usd: v.usd } : bad(`limit.usd is ${LIMITS.minUsd} to ${LIMITS.maxUsd}`);
  return within(v.tokens, LIMITS.minTokens, LIMITS.maxTokens) ? { tokens: Math.floor(v.tokens) } : bad(`limit.tokens is ${LIMITS.minTokens} to ${LIMITS.maxTokens}`);
}

/** The model and the limit against what the provider offers: an unknown one is refused, never silently replaced. */
function checkChoices(req: ChatRequest, about: ProviderInfo): void {
  const model = req.model === undefined ? about.models?.find((m) => m.default) : about.models?.find((m) => m.id === req.model);
  if (req.model !== undefined && !model) bad(`${about.label} does not offer the model '${req.model}'`);
  if (!req.limit) return;
  if (!about.limits) bad(`${about.label} cannot end an answer at a limit`);
  if ('usd' in req.limit && !model?.price) bad(`the price of ${model?.label ?? 'this model'} is not known: set the limit in tokens`);
}

/** The context as the agent reads it: a short block before the message. Empty without context. */
export function contextText(ctx: ChatContext = {}, changed = false, decisions: ProposalDecision[] = [], notes: string[] = []): string {
  const one = (s: string) => s.replace(/\s+/g, ' ').trim();
  const rows: string[] = [];
  // without this a model answers from what it read before, such as names that an accepted proposal has changed
  if (changed) rows.push('draft: edited since your last answer, inspect again');
  for (const d of decisions) {
    const groups = d.groups?.length ? `, groups ${d.groups.map(one).join(', ')}` : '';
    rows.push(`proposal ${one(d.id)}: ${d.decision === 'undone' ? 'accepted and then undone by the person, so the draft does not have it' : `${d.decision} by the person${groups}`}`);
  }
  rows.push(...notes.map(one));
  if (ctx.view) rows.push(`view: ${ctx.view}`);
  if (ctx.floor) rows.push(`floor: ${one(ctx.floor)}`);
  if (ctx.selection?.length) rows.push(`selected: ${ctx.selection.map((r) => `${one(r.kind)} ${one(r.id)} "${one(r.label)}"`).join('; ')}`);
  return rows.length ? `[Editor]\n${rows.join('\n')}\n[/Editor]\n\n` : '';
}

/** The name of the room with this key in the draft, if it has one. */
function roomName(draft: string, key?: string): string | undefined {
  if (!key) return undefined;
  try {
    for (const f of parseYaml(draft)?.floors ?? []) for (const r of f?.rooms ?? []) if (String(r?.key) === key && typeof r?.name === 'string') return r.name;
  } catch { /* the agent's tools say what is wrong with the draft */ }
  return undefined;
}

/** As `inspect` reports it: sha256 of the file's bytes, base64url. */
export const revisionOf = (text: string) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('base64url');

interface Conversation {
  id: string; folder: string; provider?: ProviderId; session?: string; revision?: string; busy: boolean; used: number;
  /** the house's files as copied into the folder */
  files: Copied;
  /** messages of stopped turns that no session of the agent holds, told with the next one */
  unheard: string[];
  /** photos were sent in this conversation: from then on its proposals follow the photo rules (#403) */
  photos?: boolean;
}
export interface Turn { run(emit: (e: AgentEvent) => void, signal: AbortSignal): Promise<void> }
export interface SessionsOptions {
  providers: Provider[];
  /** where conversation folders go (default the system's temporary folder) */
  root?: string;
  /** a conversation idle this long is forgotten (default an hour) */
  idleMs?: number;
  maxConversations?: number;
  turnMs?: number;
  running?: number;
  /** the folder of a served house, by its name */
  houseDir?: (name: string) => string | undefined;
}

/** A one-shot task's share of the server: its folder, and one of the places for running turns. */
export interface TaskSlot {
  folder: string;
  /** aborted when the server stops */
  signal: AbortSignal;
  /** removes the folder and what providers kept for it, and frees the place */
  release(): Promise<void>;
}

export class AgentSessions {
  private conversations = new Map<string, Conversation>();
  private active = new Map<Conversation, AbortController>();
  private sweeper: Timer;
  private onExit = () => { for (const c of this.conversations.values()) rmSync(c.folder, { recursive: true, force: true }); };
  readonly root: string;
  closed = false;

  constructor(private opt: SessionsOptions) {
    this.root = opt.root ?? tmpdir();
    this.sweeper = setInterval(() => this.expire(), 60_000);
    this.sweeper.unref?.();
    process.on('exit', this.onExit);
    this.sweepDead();
  }

  get running() { return this.active.size; }
  get size() { return this.conversations.size; }
  folderOf(id: string) { return this.conversations.get(id)?.folder; }

  private provider(id: ProviderId) { return this.opt.providers.find((p) => p.id === id); }
  async info(): Promise<AgentInfo> { return { providers: await Promise.all(this.opt.providers.map((p) => p.info())) }; }
  ids(): ProviderId[] { return this.opt.providers.map((p) => p.id); }

  /** Folders a server that is no longer running left behind (it was killed). Only ours: by name, with a dead pid. */
  private sweepDead() {
    let names: string[] = [];
    try { names = readdirSync(this.root); } catch { return; }
    for (const n of names) {
      const m = FOLDER.exec(n);
      if (!m || Number(m[1]) === process.pid) continue;
      try { process.kill(Number(m[1]), 0); continue; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') continue; }
      const folder = join(this.root, n);
      for (const p of this.opt.providers) try { p.forget?.(folder); } catch { /* best effort */ }
      rmSync(folder, { recursive: true, force: true });
    }
  }

  private expire() {
    const idle = this.opt.idleMs ?? 3_600_000, now = Date.now();
    for (const c of [...this.conversations.values()]) if (!c.busy && now - c.used > idle) void this.forget(c.id);
  }

  /** Reserves a turn: refuses at once when the server is busy or stopping, so the page gets a plain status. */
  async start(req: ChatRequest): Promise<Turn> {
    if (this.closed) throw new AgentFailure('unavailable', 'the server is stopping');
    const provider = this.provider(req.provider);
    if (!provider) throw new AgentFailure('invalid_input', `no provider '${req.provider}'`);
    let conv = this.conversations.get(req.conversation);
    if (conv?.busy) throw new AgentFailure('busy', 'this conversation is still answering: stop it or wait');
    if (this.active.size >= (this.opt.running ?? LIMITS.running)) throw new AgentFailure('busy', 'other conversations are answering: try again when one ends');
    if (!conv) {
      const max = this.opt.maxConversations ?? 20;
      const idle = [...this.conversations.values()].filter((c) => !c.busy).sort((a, b) => a.used - b.used);
      while (this.conversations.size >= max && idle.length) await this.forget(idle.shift()!.id);
      if (this.conversations.size >= max) throw new AgentFailure('busy', 'too many conversations');
      const again = this.conversations.get(req.conversation);   // created while this one waited
      if (again) return this.start(req);
      const folder = await this.makeFolder();
      await mkdir(join(folder, 'house'), { recursive: true, mode: 0o700 });
      conv = { id: req.conversation, folder, busy: false, used: Date.now(), files: new Map(), unheard: [] };
      this.conversations.set(conv.id, conv);
    }
    const c = conv;
    c.busy = true;
    const ac = new AbortController();
    this.active.set(c, ac);
    let ran = false;
    return { run: (emit, signal) => { if (ran) throw new Error('a turn runs once'); ran = true; return this.run(c, provider, req, ac, emit, signal); } };
  }

  /** For a one-shot task (#418): the same limit of turns at once, the same private folder and clean-up (release,
   *  server stop, process exit, a killed server's leftovers). Its id is one no request can name. */
  async reserve(): Promise<TaskSlot> {
    if (this.closed) throw new AgentFailure('unavailable', 'the server is stopping');
    if (this.active.size >= (this.opt.running ?? LIMITS.running)) throw new AgentFailure('busy', 'other requests are being answered: try again when one ends');
    const c: Conversation = { id: `task:${randomBytes(12).toString('hex')}`, folder: '', busy: true, used: Date.now(), files: new Map(), unheard: [] };
    const ac = new AbortController();
    this.active.set(c, ac);   // counted before the folder is made, so requests arriving together cannot all pass
    try { c.folder = await this.makeFolder(); } catch (e) { this.active.delete(c); throw e; }
    this.conversations.set(c.id, c);
    const release = async () => { this.active.delete(c); c.busy = false; await this.forget(c.id); };
    if (this.closed) { await release(); throw new AgentFailure('unavailable', 'the server is stopping'); }
    return { folder: c.folder, signal: ac.signal, release };
  }

  private async makeFolder(): Promise<string> {
    const folder = await mkdtemp(join(this.root, `home-studio-chat-${process.pid}-`));
    if (!FOLDER.test(folder.slice(this.root.length + 1))) { await rm(folder, { recursive: true, force: true }); throw new AgentFailure('unavailable', 'could not make a private folder'); }
    return folder;
  }

  private async run(c: Conversation, provider: Provider, req: ChatRequest, ac: AbortController, emit: (e: AgentEvent) => void, signal: AbortSignal) {
    const stopped = () => ac.abort(new AgentFailure('provider_failed', 'stopped'));
    if (signal.aborted) stopped(); else signal.addEventListener('abort', stopped, { once: true });
    let heard = false;   // the provider's session holds this turn's message
    const timer = setTimeout(() => ac.abort(new AgentFailure('timeout', `no answer within ${Math.round((this.opt.turnMs ?? LIMITS.turnMs) / 1000)} s`)), this.opt.turnMs ?? LIMITS.turnMs);
    try {
      const about = await provider.info();
      if (!about.available) throw new AgentFailure('unavailable', `${provider.id} is not available on this computer`);
      if (req.photos && !about.photos) throw new AgentFailure('invalid_input', `${about.label} cannot look at photos`);
      checkChoices(req, about);
      const houseDir = join(c.folder, 'house'), house = join(houseDir, 'house.yaml'), proposals = join(houseDir, '.home-studio', 'proposals');
      const tmp = `${house}.${randomBytes(6).toString('hex')}.tmp`;
      await writeFile(tmp, req.draft.text, { mode: 0o600 });
      await rename(tmp, house);
      const source = req.house === undefined ? undefined : this.opt.houseDir?.(req.house);
      const notes = await syncAssets(req.draft.text, source, houseDir, c.files);
      if (c.provider !== provider.id) c.unheard = [];
      const resume = c.provider === provider.id ? c.session : undefined;
      const revision = revisionOf(req.draft.text);
      const context = contextText(req.context, !!resume && c.revision !== revision, req.decisions, notes) + (req.photos ? photoContext(req.photos, roomName(req.draft.text, req.photos.room)) : '');
      if (req.photos) c.photos = true;
      const earlier = c.unheard.length
        ? `[Earlier in this conversation]\nThe person wrote the following and stopped you before you answered:\n${c.unheard.join('\n---\n')}\n[/Earlier]\n\n` : '';
      c.provider = provider.id;
      emit({ type: 'start', revision, sent: { message: req.message.length, draft: req.draft.text.length, context: context.length,
        ...(req.photos ? { photos: { count: req.photos.images.length, bytes: photoBytes(req.photos) } } : {}) } });

      const seen = new Map<string, string>();
      const read = async () => {
        const names = await readdir(proposals).catch(() => [] as string[]);
        const out: [string, string][] = [];
        for (const n of names.filter((n) => n.endsWith('.json')).sort()) {
          const s = await readFile(join(proposals, n), 'utf8').catch(() => null);
          if (s !== null) out.push([n, s]);
        }
        return out;
      };
      for (const [n, s] of await read()) seen.set(n, s);
      let scanning = Promise.resolve();
      const scan = () => (scanning = scanning.then(async () => {
        for (const [n, s] of await read()) {
          if (seen.get(n) === s) continue;
          seen.set(n, s);
          try {
            const p = parseProposal(JSON.parse(s));
            if (p.revision !== revision || p.status !== 'open' || p.house !== 'house.yaml') continue;
            // the MCP server applied the photo rules; anything else that reached the folder is not shown
            const problems = c.photos ? photoProblems(p.groups, { needGuesses: true }) : [];
            if (problems.length) emit({ type: 'text', delta: `\n\n(Proposal "${p.title}" was set aside: ${problems.slice(0, 3).join('; ')}.)\n\n` });
            else emit({ type: 'proposal', proposal: p });
          } catch { /* half written or not a proposal: the next scan sees it again if it changes */ }
        }
      }));

      const result = await provider.turn({ folder: c.folder, house, revision, prompt: earlier + context + req.message, message: req.message, resume, signal: ac.signal,
        ...(req.photos ? { images: req.photos.images } : {}), ...(c.photos ? { photoRules: true } : {}),
        ...(req.model !== undefined ? { model: req.model } : {}), ...(req.limit ? { limit: req.limit } : {}) },
        (e: ProviderEvent) => {
          // kept even when stopped, so the next message continues from here
          if (e.type === 'session') { heard = true; c.session = e.session; c.revision = revision; c.unheard = []; return; }
          if (ac.signal.aborted) return;
          if (e.type === 'tool_done') void scan();
          // behind any scan in progress, so a tool's proposal is sent before what the agent says next
          else scanning = scanning.then(() => { if (!ac.signal.aborted) emit(e); });
        }).finally(() => scanning);   // nothing queued may arrive after `done` or `error`
      await scan();
      if (ac.signal.aborted) throw ac.signal.reason;
      c.unheard = [];
      c.session = result.session;
      c.revision = revision;
      emit({ type: 'done', ...(result.usage ? { usage: result.usage } : {}), ...(result.limited && req.limit ? { limited: req.limit } : {}) });
    } catch (e) {
      if (ac.signal.aborted && !heard) c.unheard = [...c.unheard, req.message].slice(-3);
      const f = ac.signal.aborted && ac.signal.reason instanceof AgentFailure ? ac.signal.reason : e;
      emit(f instanceof AgentFailure ? { type: 'error', code: f.code, message: f.message, ...(f.gaveUp ? { gaveUp: f.gaveUp } : {}) }
        : { type: 'error', code: 'provider_failed', message: `the turn failed: ${String((f as Error)?.message ?? f).split('\n')[0]!.slice(0, 200)}` });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stopped);
      this.active.delete(c);
      c.busy = false;
      c.used = Date.now();
    }
  }

  /** Stops a running turn, removes the folder and what the provider kept for it. */
  async forget(id: string): Promise<boolean> {
    const c = this.conversations.get(id);
    if (!c) return false;
    this.conversations.delete(id);
    const ac = this.active.get(c);
    if (ac) {
      ac.abort(new AgentFailure('provider_failed', 'the conversation was closed'));
      for (let i = 0; i < 100 && this.active.has(c); i++) await Bun.sleep(50);
    }
    for (const p of this.opt.providers) try { await p.forget?.(c.folder); } catch { /* best effort */ }
    await rm(c.folder, { recursive: true, force: true });
    return true;
  }

  /** Server stop: every turn is stopped and every folder removed. */
  async close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.sweeper);
    await Promise.all([...this.conversations.keys()].map((id) => this.forget(id)));
    process.off('exit', this.onExit);
  }
}
