// The editor's chat dock (#273, development server only): connect to an agent, choose what goes with a message,
// read the streamed answer and review proposals. The contract is src/agent/protocol.ts; the server side is elsewhere.
// Nothing here edits or saves the house: proposals are reviewed by proposal-review.ts. Model and server text is
// only ever set as textContent.
import { fetchFeatures } from './hosted.ts';
import { LIMITS, type AgentErrorCode, type AgentEvent, type AgentInfo, type ChatContext, type ChatRequest, type ContextRef, type ProposalDecision, type GaveUp, type ProviderInfo, type ServiceTrouble } from '../agent/protocol.ts';
import { chatChoices, dollars, limitText } from './chat-choices.ts';
import { chatMarks } from './chat-marks.ts';
import { kb, photoTray } from './chat-photos.ts';
import type { Editor, Selection } from './editor.ts';
import { proposalCard, revisionOf } from './proposal-review.ts';
import { withoutViewPhotos } from '../core/view-photo-text.ts';
import { refOf } from './selection-set.ts';
import type { Viewport } from './viewport.ts';
import { lang, msg, t, tn } from './i18n.ts';

export interface AgentPanelOptions {
  /** finishes a half-typed panel field, so the draft sent is what the person sees; false = it is invalid */
  commit?: () => boolean;
  /** show an object a proposal changes: switch floor, select, frame it */
  goTo?: (s: Selection) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
const count = (n: number) => n.toLocaleString(lang);

const ERRORS: Record<AgentErrorCode, string> = {
  invalid_input: msg('The server refused the message'),
  unavailable: msg('The agent is not available'),
  busy: msg('The agent is busy'),
  timeout: msg('The agent took too long'),
  provider_failed: msg('The agent failed'),
};

/** The service behind the agent did not take the request (#274). */
const TROUBLE: Record<ServiceTrouble, string> = {
  busy: msg('The service is busy'),
  rate: msg('The service asks for a pause: too much was sent in a short time'),
  spend: msg('The account has reached its spending limit'),
  server: msg('The service has a problem'),
  connection: msg('No contact with the service'),
};
function gaveUpText(g: GaveUp): string {
  if (g.why === 'spend') return t('Asking again does not help until the limit is raised or starts over.');
  const minutes = Math.ceil((g.seconds ?? 0) / 60);
  return [...(g.tries > 1 ? [t('It was asked {n} times without an answer.', { n: g.tries })] : []),
    minutes ? tn(minutes, 'Try again in about {n} minute.', 'Try again in about {n} minutes.') : t('Try again in a while.')].join(' ');
}

/** Shows the toolbar button and the dock, if this server offers an agent. */
export async function mountAgentPanel(ed: Editor, vp: Viewport, opts: AgentPanelOptions = {}): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>('#chat-button');
  const dock = document.querySelector<HTMLElement>('#chat');
  const main = dock?.parentElement;
  if (!button || !dock || !main) return;
  let providers: ProviderInfo[];
  try {
    // Ask only a server that says it has an agent: elsewhere the request would just log a 404 in the console.
    const features = await fetchFeatures({ signal: AbortSignal.timeout(10_000) });
    if (!features.ok) return;
    if ((await features.json() as { agent?: boolean }).agent !== true) return;
    const r = await fetch('api/agent', { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return;
    providers = ((await r.json()) as AgentInfo).providers;
    if (!Array.isArray(providers)) return;
  } catch { return; }          // a static build, or no agent: no button

  let connected: ProviderInfo | null = null;
  let conversation = crypto.randomUUID();
  let used = false;            // the server holds something for this conversation
  let turn: AbortController | null = null;
  let session = ed.session;
  const cards = new Map<string, HTMLElement>();   // by proposal id: a repeated one replaces its card
  // What was done with the cards, and what the agent has already been told of it (by proposal id).
  const decided = new Map<string, ProposalDecision>(), told = new Map<string, string>();
  const removed = new Set<string>();       // context chips taken away: 'view', 'floor', 'sel:<id>'
  let selectionKey = '';

  // --- the dock ----------------------------------------------------------------------------------
  const who = el('span', { class: 'chat-who' });
  const fresh = el('button', { type: 'button', class: 'chat-new', title: t('Forget this conversation and start another') }, t('New conversation'));
  const close = el('button', { type: 'button', class: 'chat-close ghost', 'aria-label': t('Close chat'), title: t('Close chat') }, '×');
  const head = el('div', { class: 'chat-head' }, el('strong', {}, t('Chat')), who, fresh, close);

  const connect = el('div', { class: 'chat-connect' });
  const log = el('div', { class: 'chat-log', role: 'log', 'aria-label': t('Conversation'), 'aria-live': 'off', tabindex: '0' });
  const activity = el('div', { class: 'chat-activity', role: 'status' });
  const chips = el('div', { class: 'chat-chips', role: 'group', 'aria-label': t('Context sent with the message') });
  const sends = el('p', { class: 'chat-sends' });
  const input = el('textarea', { class: 'chat-input', rows: '3', maxlength: String(LIMITS.message), placeholder: t('Ask about this house…'), 'aria-label': t('Message') });
  const send = el('button', { type: 'submit', class: 'chat-send primary' }, t('Send'));
  const stop = el('button', { type: 'button', class: 'chat-stop' }, t('Stop'));
  const photos = photoTray(() => { placeholder(); renderContext(); }, (text) => notice(text));
  const choices = chatChoices();
  const placeholder = () => { input.placeholder = photos.count() ? t('What should it draft from these photos? Empty: furniture, doors, windows and finishes') : t('Ask about this house…'); };
  const form = el('form', { class: 'chat-form' }, photos.element, chips, sends, choices.element, input, el('div', { class: 'chat-actions' }, photos.button, el('span', { class: 'chat-gap' }), send, stop));
  dock.replaceChildren(head, connect, log, activity, form);

  // --- connect -------------------------------------------------------------------------------------
  function renderConnect(): void {
    const usable = providers.filter((p) => p.available);
    let chosen = usable.find((p) => p.id === connected?.id) ?? usable[0];
    const facts = el('div', { class: 'chat-facts' });
    const show = () => facts.replaceChildren(...(chosen ? [
      el('dl', {}, el('dt', {}, t('Provider')), el('dd', {}, chosen.label + (chosen.version ? ' ' + chosen.version : '')),
        el('dt', {}, t('Messages go to')), el('dd', {}, chosen.destination),
        ...(chosen.models?.length ? [el('dt', {}, t('Models')), el('dd', {}, chosen.models.map((m) => m.label).join(', '))] : [])),
      ...(chosen.note ? [el('p', { class: 'muted' }, chosen.note)] : []),
    ] : []));
    const list = el('fieldset', {}, el('legend', {}, t('Provider')), ...providers.map((p) => {
      const radio = el('input', { type: 'radio', name: 'chat-provider', value: p.id });
      radio.checked = p === chosen;
      radio.disabled = !p.available;
      radio.onchange = () => { chosen = p; show(); };
      return el('label', {}, radio, ' ', p.label, ...(p.available ? [] : [el('small', {}, p.note ? t(' — unavailable: {why}', { why: p.note }) : t(' — unavailable'))]));
    }));
    const go = el('button', { type: 'button', class: 'chat-go primary' }, t('Connect'));
    go.disabled = !chosen;
    go.onclick = () => {
      if (!chosen) return;
      if (connected && connected.id !== chosen.id) reset(t('Switched to {name}. This is a new conversation.', { name: chosen.label }));
      connected = chosen;
      choosing = false;
      refresh();
      input.focus();
    };
    connect.replaceChildren(
      el('p', {}, t('Ask an agent about the house you are editing. It reads a copy of the draft and can suggest changes for you to review. It cannot save, publish or control devices.')),
      list, facts,
      el('p', { class: 'muted' }, t('With each message: what you type, the whole unsaved house draft, and the context chips you keep. Nothing is sent until you connect and press Send.')),
      ...(chosen ? [] : [el('p', { class: 'chat-error' }, t('No provider is available.'))]),
      go);
    show();
  }

  let choosing = false;
  const change = el('button', { type: 'button', class: 'chat-change link' }, t('Change|provider'));
  change.onclick = () => { stopTurn(); choosing = true; refresh(); };

  // --- context -------------------------------------------------------------------------------------
  const view = (): NonNullable<ChatContext['view']> => (vp.site ? 'site' : vp.mode === 'plan' ? 'plan' : '3d');

  function contextParts(): { key: string; label: string }[] {
    if (!ed.doc) return [];
    const parts: { key: string; label: string }[] = [];
    for (const s of ed.selected) parts.push({ key: 'sel:' + refOf(s), label: s.label });
    parts.push({ key: 'view', label: ({ plan: t('View: plan'), '3d': t('View: 3D'), site: t('View: whole plot') })[view()] });
    if (!vp.site) parts.push({ key: 'floor', label: t('Floor: {name}', { name: vp.roof ? ed.house?.roofLevel?.name ?? t('Roof') : ed.raw.floors?.[vp.floor]?.name ?? ed.floorId }) });
    return parts;
  }

  function context(): ChatContext {
    const c: ChatContext = {};
    if (!removed.has('view')) c.view = view();
    if (!vp.site && !removed.has('floor')) c.floor = ed.floorId;
    const selection: ContextRef[] = ed.selected.filter((s) => !removed.has('sel:' + refOf(s)))
      .slice(0, LIMITS.selection).map((s) => ({ kind: s.kind, id: refOf(s), label: s.label.slice(0, 200) }));
    if (selection.length) c.selection = selection;
    return c;
  }

  /** What the next message tells about the cards. An accepted card that is open again was undone. */
  function news(): ProposalDecision[] {
    return [...decided.values()].map((d): ProposalDecision => (d.decision === 'accepted' && cards.get(d.id)?.dataset.state !== 'accepted'
      ? { id: d.id, decision: 'undone' } : d)).filter((d) => told.get(d.id) !== d.decision).slice(0, LIMITS.decisions);
  }
  log.addEventListener('proposal-accepted', (e) => {
    const d = (e as CustomEvent<{ groups: string[]; proposal: { id: string } }>).detail;
    told.delete(d.proposal.id);
    decided.set(d.proposal.id, { id: d.proposal.id, decision: 'accepted', groups: d.groups.slice(0, LIMITS.decisions) });
    renderContext();
  });
  log.addEventListener('proposal-rejected', (e) => {
    const { id } = (e as CustomEvent<{ proposal: { id: string } }>).detail.proposal;
    decided.set(id, { id, decision: 'rejected' });
    renderContext();
  });

  let draftChars = 0;
  let contextSignature = '';
  function renderContext(): void {
    const selected = ed.selected.map(refOf).join(' ');
    if (selected !== selectionKey) {      // a new selection is offered again
      selectionKey = selected;
      for (const k of removed) if (k.startsWith('sel:')) removed.delete(k);
    }
    const parts = contextParts();
    contextSignature = `${ed.doc ? view() : ''}|${vp.floor}`;
    const kept = parts.filter((p) => !removed.has(p.key));
    const over = kept.filter((p) => p.key.startsWith('sel:')).length - LIMITS.selection;
    const shown = kept.map((p) => {
      const x = el('button', { type: 'button', 'aria-label': t('Remove {name}', { name: p.label }), title: t('Do not send this') }, '×');
      x.onclick = () => { removed.add(p.key); renderContext(); input.focus(); };
      return el('span', { class: 'chat-chip', 'data-key': p.key }, p.label, x);
    });
    if (kept.length < parts.length) {
      const back = el('button', { type: 'button', class: 'chat-restore link' }, t('Restore removed ({n})', { n: parts.length - kept.length }));
      back.onclick = () => { removed.clear(); renderContext(); };
      shown.push(back);
    }
    chips.replaceChildren(...shown);
    const pics = photos.summary();
    if (!ed.doc || !connected) { sends.textContent = t('Open a house to ask about it.'); return; }
    const what = [t('your message'), ...(pics ? [pics] : []), t('the unsaved draft ({n} characters)', { n: count(draftChars) }),
      ...(news().length ? [t('what you did with its proposals')] : [])].join(', ');
    sends.textContent = [kept.length ? t('Sends {what} and the context above.', { what }) : t('Sends {what}. No other context.', { what }),
      ...(over > 0 ? [t('Only the first {n} selected objects are sent.', { n: LIMITS.selection })] : []),
      t('Destination: {where}', { where: connected.destination })].join(' ');
  }

  function measureDraft(): void {
    draftChars = ed.doc ? withoutViewPhotos(ed.doc.toString()).length : 0;
  }

  function refresh(): void {
    const talking = !!connected && !choosing;
    who.replaceChildren(...(talking ? [el('span', { title: connected!.destination }, connected!.label), change] : []));
    connect.hidden = talking;
    log.hidden = activity.hidden = form.hidden = fresh.hidden = !talking;
    if (!talking) renderConnect();
    send.hidden = !!turn;
    stop.hidden = !turn;
    send.disabled = !ed.doc;
    photos.offer(talking && !!connected!.photos);
    choices.offer(connected);
    if (talking) {
      photos.rooms((ed.raw?.floors?.[vp.floor]?.rooms ?? []).filter((r: any) => r?.key !== undefined).map((r: any) => ({ key: String(r.key), name: String(r.name ?? r.key) })));
      measureDraft(); renderContext();
    }
  }

  // --- the conversation ------------------------------------------------------------------------------
  const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  function add(node: Node, into: HTMLElement = log): void {
    const follow = atBottom();
    into.append(node);
    if (follow) log.scrollTop = log.scrollHeight;
  }
  const notice = (text: string) => add(el('p', { class: 'chat-note' }, text));

  function forget(): void {
    if (!used) return;
    used = false;
    void fetch('api/agent/chat?conversation=' + encodeURIComponent(conversation), { method: 'DELETE', keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => {});
  }
  function stopTurn(): void { turn?.abort(); }
  function reset(why = ''): void {
    stopTurn();
    turn = null;
    forget();
    conversation = crypto.randomUUID();
    removed.clear();
    photos.clear();
    cards.clear();
    decided.clear();
    told.clear();
    log.replaceChildren();
    activity.textContent = '';
    if (why) notice(why);
    refresh();
  }

  async function ask(): Promise<void> {
    // sent to the provider as it is; the bubble shows it in the page's language
    const standard = !input.value.trim() && photos.count() > 0;
    const message = input.value.trim() || (standard ? 'Plan this room from the photos: propose its furniture, doors and windows, and finishes.' : '');
    if (!message || turn || !connected || !ed.doc) return;
    if (ed.designs) return ed.toast(t('Go back to the present to ask about the house.'), { label: t('Back to present'), run: () => ed.leaveDesigns() });
    if (opts.commit && !opts.commit()) return;
    const chosen = choices.take();
    if (!chosen) return;
    const whole = ed.doc.toString(), text = withoutViewPhotos(whole);      // photos of the home stay here, their names too (#934)
    if (text.length > LIMITS.draft) return void add(el('p', { class: 'chat-error', role: 'alert' }, t('The draft is too large to send ({n} of at most {max} characters).', { n: count(text.length), max: count(LIMITS.draft) })));
    const request: ChatRequest = { provider: connected.id, conversation, message, draft: { text }, context: context(), ...chosen };
    if (ed.source?.example) request.house = ed.source.example;
    const decisions = news();
    if (decisions.length) request.decisions = decisions;
    const pics = connected.photos ? photos.take() : null;
    if (pics) request.photos = pics.set;
    const reply = el('div', { class: 'chat-msg agent' });
    const asked = el('div', { class: 'chat-msg you' }, ...(pics ? [el('div', { class: 'chat-sent-photos' }, ...pics.urls.map((src, i) => el('img', { src, alt: t('Photo {n}', { n: i + 1 }) })))] : []), standard ? t('Plan this room from the photos: propose its furniture, doors and windows, and finishes.') : message);
    add(asked);
    add(reply);
    log.scrollTop = log.scrollHeight;
    input.value = '';
    const own = turn = new AbortController();
    const mine = () => turn === own;
    let timedOut = false;
    const watchdog = setTimeout(() => { timedOut = true; own.abort(); }, LIMITS.turnMs + 30_000);
    activity.textContent = t('Waiting for the agent…');
    refresh();
    let started = false, ended = false, words: HTMLElement | null = null, said = '', tools = 0;
    const fail = (title: string, detail: string, said = '') => {
      ended = true;
      add(el('p', { class: 'chat-error', role: 'alert' }, `${title}. ${detail}`, ...(said ? [el('small', {}, said)] : [])), reply);
      if (!started && !input.value && !standard) input.value = message;      // nothing was answered: the message is not lost
      if (!started && pics) photos.restore();                    // nor the photos
    };
    const handle = (event: AgentEvent) => {
      if (event.type === 'start') {
        activity.textContent = t('Thinking…');
        const p = event.sent.photos;
        const sizes = { message: count(event.sent.message), draft: count(event.sent.draft), context: count(event.sent.context) };
        add(el('p', { class: 'chat-sent' }, p
          ? tn(p.count, 'Sent {message} characters of message, {draft} of draft, {context} of context, {n} photo ({size}).', 'Sent {message} characters of message, {draft} of draft, {context} of context, {n} photos ({size}).', { ...sizes, size: kb(p.bytes) })
          : t('Sent {message} characters of message, {draft} of draft, {context} of context.', sizes)), asked);
        return;
      }
      if (event.type === 'waiting') {
        const text = t('{trouble}. Trying again in {s} s (try {n} of {max}).', { trouble: t(TROUBLE[event.why] ?? TROUBLE.server), s: event.seconds, n: event.attempt, max: event.tries });
        activity.textContent = text;
        setTimeout(() => { if (mine() && activity.textContent === text) activity.textContent = t('Waiting for the agent…'); }, event.seconds * 1000);
        return;
      }
      if (event.type === 'error' && event.gaveUp) return fail(t(TROUBLE[event.gaveUp.why] ?? TROUBLE.server), gaveUpText(event.gaveUp), String(event.message));
      if (event.type === 'error') return fail(t(ERRORS[event.code] ?? ERRORS.provider_failed), String(event.message));
      started = true;
      if (event.type === 'text') {
        if (!words) { add((words = el('div', { class: 'chat-text' })), reply); said = ''; }
        const follow = atBottom();
        words.replaceChildren(...chatMarks(said += event.delta).map((m) => (m.tag ? el(m.tag, {}, m.text) : m.text)));
        if (follow) log.scrollTop = log.scrollHeight;
        activity.textContent = t('Answering…');
      } else if (event.type === 'tool') {
        tools++;
        words = null;
        activity.textContent = event.summary || event.name;
      } else if (event.type === 'proposal') {
        words = null;
        decided.delete(event.proposal.id);      // a rebased proposal is a new question
        told.delete(event.proposal.id);
        // made on the text without the photos' names: the same house as the one it was asked about
        if (whole !== text && event.proposal.revision === revisionOf(text)) event.proposal.revision = revisionOf(whole);
        const card = proposalCard(ed, event.proposal, { goTo: opts.goTo }), old = cards.get(event.proposal.id);
        if (old?.isConnected) old.replaceWith(card);
        else add(card, reply);
        cards.set(event.proposal.id, card);
      } else if (event.type === 'done') {
        ended = true;
        for (const d of decisions) told.set(d.id, d.decision);
        const u = event.usage;
        const parts = [
          ...(tools ? [tn(tools, '{n} tool call', '{n} tool calls')] : []),
          ...(u ? [t('{in} tokens in, {out} out', { in: count(u.inputTokens), out: count(u.outputTokens) })] : []),
          ...(u?.costUsd ? [dollars(u.costUsd)] : []),
          ...(u && u.costUsd === undefined ? [t('cost not known')] : []),   // Codex reports no cost
        ];
        if (event.limited) add(el('p', { class: 'chat-note chat-limited' }, t('Stopped at your limit of {limit} per answer, before it was finished. Write “go on” to let it continue, or raise the limit first.', { limit: limitText(event.limited) })), reply);
        if (parts.length) add(el('p', { class: 'chat-sent' }, parts.join(' · ')), reply);
      }
    };
    try {
      used = true;
      const response = await fetch('api/agent/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: own.signal });
      if (!response.ok || !response.body) {
        const body = await response.text().catch(() => '');
        let data: any = null;
        try { data = JSON.parse(body.split('\n')[0]!); } catch { /* not JSON */ }
        const why = data?.message ?? data?.error?.message ?? data?.error ?? `HTTP ${response.status}`;
        if (mine()) fail(t(ERRORS[(data?.code ?? data?.error?.code) as AgentErrorCode] ?? ERRORS.invalid_input), String(why));
      } else {
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let rest = '';
        while (mine() && !ended) {
          const { value, done } = await reader.read();
          const lines = (rest + (value ?? '')).split('\n');
          rest = done ? '' : lines.pop()!;
          for (const line of lines) if (line.trim() && mine() && !ended) handle(JSON.parse(line) as AgentEvent);
          if (done) break;
        }
        void reader.cancel().catch(() => {});
        if (mine() && !ended) fail(t('The answer stopped early'), t('The connection closed before the agent finished.'));
      }
    } catch (e) {
      if (!mine()) return;
      if (timedOut) fail(t(ERRORS.timeout), t('The turn was stopped.'));
      else if (own.signal.aborted) add(el('p', { class: 'chat-note' }, t('Stopped.')), reply);
      else fail(t('Could not get an answer'), t('{why}. Editing still works.', { why: (e as Error).message }));
    } finally {
      clearTimeout(watchdog);
      if (mine()) {
        turn = null;
        activity.textContent = '';
        refresh();
      }
    }
  }

  form.onsubmit = (e) => { e.preventDefault(); void ask(); };
  input.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void ask(); } };
  stop.onclick = () => { stopTurn(); input.focus(); };
  fresh.onclick = () => { reset(); input.focus(); };

  // --- opening, closing and following the editor --------------------------------------------------------
  function open(on: boolean): void {
    dock!.hidden = !on;
    main!.classList.toggle('chat-open', on);
    button!.setAttribute('aria-expanded', String(on));
    button!.classList.toggle('on', on);
    if (!on) return;
    refresh();
    (connected && !choosing ? input : connect.querySelector<HTMLElement>('.chat-go'))?.focus();
  }
  button.onclick = () => open(!!dock.hidden);
  close.onclick = () => { open(false); button.focus(); };
  // Keys typed in the dock are not the editor's shortcuts; Ctrl/⌘ with S or Z still reach it outside the text box.
  dock.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); open(false); button.focus(); }
    else if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
  });
  ed.on((what) => {
    if (ed.session !== session) {          // another house: the agent's copy and the answers were about the old one
      const had = used;
      session = ed.session;
      reset(had ? t('Another house was opened, so this is a new conversation.') : '');
      return;
    }
    if (dock.hidden || !connected || choosing) return;
    if (what === 'doc' || what === 'model') { measureDraft(); send.disabled = !ed.doc; }
    if (what !== 'status') renderContext();
  });
  // The view and the floor change without an editor event; they always redraw.
  const afterRender = vp.onRender;
  vp.onRender = () => {
    afterRender?.();
    if (!dock.hidden && connected && !choosing && ed.doc && contextSignature !== `${view()}|${vp.floor}`) renderContext();
  };
  window.addEventListener('pagehide', forget);
  button.hidden = false;
}
